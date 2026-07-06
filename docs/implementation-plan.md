# TrainAnyway — Implementation Plan

**Version:** 1.0 · **Date:** 6 July 2026 · **Source:** [prd.md](prd.md) v1.0
**Build window:** 3 days · **Workflow:** Lovable-first hybrid (Lovable scaffolds UI on day 1 morning, all further work in Claude Code via GitHub sync)

**Repo layout (two repos, on purpose):**
- `TrainAnyway` (this repo) — docs, Supabase SQL, seed scripts, n8n workflow exports, demo runbook.
- `trainanyway-app` — created by Lovable when we scaffold; holds the PWA frontend. Lovable cannot import an existing repo, so it must own this one. Cloned locally next to this repo.

---

## 0. Prerequisites (do before Day 1, ~45 min)

| # | Task | Where | Notes |
|---|---|---|---|
| 0.1 | Supabase account + new project `trainanyway` | supabase.com | Free tier. Save: project URL, anon key, service-role key |
| 0.2 | Groq API key | console.groq.com | Free tier; OpenAI-compatible endpoint |
| 0.3 | Gemini API key (fallback) | aistudio.google.com | Free tier |
| 0.4 | Telegram bot | @BotFather in Telegram | `/newbot` → name "TrainAnyway Coach", username like `TrainAnywayBot`. Save the bot token |
| 0.5 | Lovable account | lovable.dev | Don't burn any free messages yet |
| 0.6 | n8n cloud trial | n8n.io | **Activate on Day 1 morning only** (14-day clock) |
| 0.7 | OneSignal account (P1) | onesignal.com | Skip until Day 3 |

Keep all keys in a local `.env.notes` file (gitignored) — n8n credentials store gets them on Day 1.

---

## Day 1 — Foundation

**Exit criterion: a brand-new user can onboard in chat and receive a validated week-1 plan.**

### D1.1 Supabase schema (morning, ~1h)

Run this migration in the Supabase SQL editor (matches PRD §9, plus `link_tokens` for Telegram):

```sql
create table profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text, tz text default 'Asia/Kolkata',
  goal text, fitness_level text, body_type text,
  availability jsonb,           -- {days_per_week:3, minutes_per_session:45, preferred_days:[...]}
  equipment text,               -- none | basic | full_gym
  quit_reasons text,
  motivation_weights jsonb default '{"streak":0.25,"progress":0.25,"encouragement":0.25,"accountability":0.25}',
  quiet_hours jsonb default '{"start":"21:30","end":"07:30"}',
  telegram_chat_id text,
  par_q_status text default 'pending',   -- pending | passed | gated
  onboarding_step int default 0,
  created_at timestamptz default now()
);

create table plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(user_id) on delete cascade,
  week_start date not null,
  status text default 'active',           -- active | superseded | completed
  rationale text,
  created_at timestamptz default now()
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid references plans(id) on delete cascade,
  user_id uuid references profiles(user_id) on delete cascade,
  scheduled_date date, title text,
  duration_min int, intensity text,        -- low | moderate | high
  exercise_ids jsonb,                      -- [{id, sets, reps_or_seconds}]
  fallback jsonb,                          -- 10-minute version, same shape
  when_where text,
  status text default 'planned',           -- planned | done | partial | skipped
  rpe text,                                -- too_easy | just_right | too_hard
  note text, completed_at timestamptz
);

create table exercises (
  id text primary key,                     -- slug from free-exercise-db
  name text, muscle_group text, equipment text,
  difficulty text, instructions text, image_url text,
  contraindication_tags text[] default '{}'
);

create table custom_workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(user_id) on delete cascade,
  name text, exercise_list jsonb, validated boolean default false,
  created_at timestamptz default now()
);

create table messages (
  id bigint generated always as identity primary key,
  user_id uuid references profiles(user_id) on delete cascade,
  role text,                               -- user | coach
  content text, created_at timestamptz default now()
);

create table interruptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(user_id) on delete cascade,
  type text,                               -- missed | travel | fatigue | illness | red_flag
  details jsonb, reported_at timestamptz default now(), resolution text
);

create table nudges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(user_id) on delete cascade,
  type text,                               -- workout_reminder | plan_ready | celebration | log_reminder | re_engagement
  channel text,                            -- telegram | push | in_app
  style text,                              -- streak | progress | encouragement | accountability
  content text, sent_at timestamptz default now(),
  outcome boolean, outcome_at timestamptz  -- worked out within 6h?
);

create table food_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(user_id) on delete cascade,
  description text, calories int, protein_g int, carbs_g int, fat_g int,
  logged_at timestamptz default now()
);

create table water_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(user_id) on delete cascade,
  amount_ml int default 250, logged_at timestamptz default now()
);

create table link_tokens (
  token text primary key, user_id uuid references profiles(user_id) on delete cascade,
  used boolean default false, created_at timestamptz default now()
);

-- RLS: users see only their own rows; exercises are readable by all signed-in users.
alter table profiles enable row level security;
alter table plans enable row level security;
alter table sessions enable row level security;
alter table exercises enable row level security;
alter table custom_workouts enable row level security;
alter table messages enable row level security;
alter table interruptions enable row level security;
alter table nudges enable row level security;
alter table food_logs enable row level security;
alter table water_logs enable row level security;
alter table link_tokens enable row level security;

create policy "own rows" on profiles for all using (auth.uid() = user_id);
create policy "own rows" on plans for all using (auth.uid() = user_id);
create policy "own rows" on sessions for all using (auth.uid() = user_id);
create policy "read library" on exercises for select using (auth.role() = 'authenticated');
create policy "own rows" on custom_workouts for all using (auth.uid() = user_id);
create policy "own rows" on messages for all using (auth.uid() = user_id);
create policy "own rows" on interruptions for all using (auth.uid() = user_id);
create policy "own rows" on nudges for select using (auth.uid() = user_id);
create policy "own rows" on food_logs for all using (auth.uid() = user_id);
create policy "own rows" on water_logs for all using (auth.uid() = user_id);
```

n8n uses the service-role key and bypasses RLS; the PWA uses the anon key and is fenced by it.

### D1.2 Seed the exercise library (~45 min)

Source: `free-exercise-db` (github.com/yuhonas/free-exercise-db, open license). `dist/exercises.json` has ~870 exercises with `name, level, equipment, primaryMuscles, instructions, images`.

Script `seed/seed-exercises.mjs` (in this repo): fetch the JSON, filter to a curated ~150 (bodyweight + dumbbell + barbell basics; drop anything exotic), map fields (`level→difficulty`, `primaryMuscles[0]→muscle_group`, image path → raw.githubusercontent URL), insert via service-role key.

Contraindication tags are **not** in the source — hand-tag in the script with simple rules: jumping/plyo → `knee,impact`; overhead presses → `shoulder`; loaded spinal flexion/deadlifts → `lower_back`. ~30 lines of mapping. Imperfect but deterministic, and R9 only needs honest coverage of common complaints.

### D1.3 Lovable scaffold (early afternoon, ~1h + sync setup)

Budget: **2 prompts.** Then enable GitHub sync and never generate logic in Lovable again.

**Prompt 1 (the shell):**
> Build a mobile-first PWA called TrainAnyway — an AI fitness coach. React + Tailwind. Dark, energetic, minimal. Four screens with bottom tab nav:
> 1. **Chat** (default): message thread (coach left, user right), text input, and support for inline "session cards" in coach messages showing workout title/duration/exercises with three buttons (Done / Partial / Skipped) that reveal an RPE picker (Too easy / Just right / Too hard) and optional note.
> 2. **Plan**: this week's sessions as cards (day, title, duration, intensity, exercise list with thumbnail images, a "10-min version" expander). Same log buttons.
> 3. **Progress**: week-based streak counter ("5 consistent weeks"), adherence % ring, water tracker (+250 ml button, daily total), simple history list of past weeks (planned vs completed).
> 4. **Settings**: "Connect Telegram" button, quiet-hours display, sign out.
> Auth screen: email magic link via Supabase, plus a prominent "Try the demo" button that signs in with fixed credentials. Connect Supabase (I'll provide the project). Chat send must POST `{user_id, message}` to an environment-configured webhook URL (VITE_N8N_CHAT_WEBHOOK) and append the returned `{reply, cards}` to the thread. PWA manifest + installability. No workout logic in the frontend — it only renders what the webhook and database return.

**Prompt 2:** visual fixes only (spacing, empty states, loading states). Anything deeper gets fixed in code after sync.

Then: enable GitHub sync → repo `trainanyway-app` under `kaushikkumarparija-ui` → clone locally → all further edits in Claude Code, `git push` syncs back to Lovable's preview/hosting URL.

### D1.4 n8n WF1 — chat agent (rest of day)

Activate the n8n trial now. Add credentials: Supabase (service key), Groq, Gemini, Telegram (token).

**WF1 node outline:**
1. **Webhook** `POST /chat` — body `{user_id, message}`.
2. **Supabase: get profile** (+ `onboarding_step`, `par_q_status`).
3. **Code: red-flag scan** (deterministic, before any LLM): regex for chest pain / dizziness / fainting / sharp pain → if hit: write `interruptions(red_flag)`, return the fixed halt-and-see-a-doctor reply. **This branch never reaches the LLM.**
4. **IF onboarding incomplete** → **Code: onboarding state machine** — scripted question sequence (goal → level → days/time → equipment → body type → quit reasons → what's kept you going → PAR-Q batch). The LLM only *rephrases* the next scripted question warmly; it never chooses what to ask. Answers parsed (LLM extraction for free-text ones), written to `profiles`, `onboarding_step` incremented. PAR-Q "yes" → `par_q_status='gated'`, fixed gate message, stop. Final step → set `passed`, trigger plan generation (same logic as WF2, executed inline), return plan + rationale.
5. **ELSE active user** → **HTTP: Groq intent classify** — one cheap call, labels: `log_workout | trade_off | interruption_travel | interruption_fatigue | interruption_illness | food_log | water_log | question | smalltalk`. → **Switch** per intent:
   - *trade_off*: build adjusted session via LLM (JSON out) → **Code: rulebook validator** → update session → reply with why.
   - *interruption_**: per-type handler (J3–J5 logic; illness sets a `recovery` flag on profile) → validator → reply.
   - *log_workout / food_log / water_log*: LLM extraction → insert row → short acknowledgment.
   - *question / smalltalk*: coach persona reply (context: profile + this week).
6. **Code: tone validator** on every outgoing text (guilt-phrase blocklist, diet-prescription blocklist — see §Rulebook).
7. **Supabase: insert messages** (user + coach rows). **Respond to Webhook** `{reply, cards}`.

**LLM calls:** HTTP Request nodes to Groq's OpenAI-compatible endpoint (`llama-3.3-70b-versatile` or current best free); on error/429, the node's error output routes to a Gemini HTTP node with the same prompt (the fallback chain pattern from RenovateIQ). Temperature 0.3 for JSON tasks, 0.8 for nudge lines.

### Day 1 gate check
- [ ] New user onboards end-to-end in chat, gets a week-1 plan with rationale, sessions visible on Plan tab.
- [ ] PAR-Q "yes" produces the gate, no plan.
- [ ] "My chest hurts" produces the red-flag halt without touching the LLM.

---

## Day 2 — The loop

**Exit criterion: J2–J5 work end-to-end; a Telegram nudge lands on a real phone.**

### D2.1 WF2 — weekly plan engine (morning)
1. **Schedule Trigger** hourly → **Code:** users whose local time is Sunday 18:00–19:00 (from `profiles.tz`).
2. Per user: **Supabase:** last week's sessions + RPE + interruptions + adherence.
3. **HTTP LLM: plan JSON** (see §Prompts — includes progression logic hints, fallback versions, exercise IDs only).
4. **Code: rulebook validator** (R1 volume cap vs last week, R2 rest day, R9 contraindications, durations sane). On failure: one retry with violations appended to the prompt; second failure → keep last week's plan minus 10% (deterministic fallback).
5. **Supabase:** insert plan + sessions; queue `plan_ready` nudge row.
6. On plan delivery in chat: coach asks when/where per session (implementation intentions) → answers stored on `sessions.when_where`.

### D2.2 Logging + trade-off + interruptions wired to UI (midday)
- Session card buttons → direct Supabase writes from the app (status, rpe, note) — no webhook needed for taps.
- Chat-based logging and all interruption/trade-off paths already in WF1 — test each intent with real phrasing variants.
- Streak + adherence on Progress tab: computed client-side from `sessions` (weeks with ≥2 `done`).

### D2.3 Telegram + WF4 (afternoon)
1. Settings "Connect Telegram" → app inserts a random token into `link_tokens`, opens `t.me/TrainAnywayBot?start=<token>`.
2. **WF4: Telegram Trigger** — `/start <token>`: look up token (unused) → save `chat_id` to profile, mark used → welcome message. Other inbound text → **Execute Workflow WF1** with the mapped user → reply in Telegram.

### D2.4 WF3 — nudge engine (evening)
1. **Schedule Trigger** every 30 min.
2. **Code: candidates** — users with a session today not yet logged (workout_reminder), fresh plans (plan_ready), completed week (celebration).
3. **Code: cadence gate** — per user: inside quiet hours? already 2 nudges today? <4h since last? session already logged? → drop.
4. **Code: style pick** — sample from `motivation_weights`.
5. **HTTP LLM: nudge line** (≤160 chars, style-conditioned, no guilt) → tone validator.
6. **Telegram send** (fallback: insert as in-app chat message if no `chat_id`).
7. **Supabase: insert nudges row.** Separate branch: nudges older than 6h with `outcome is null` → check for a `done/partial` log since `sent_at` → set `outcome`.

### Day 2 gate check
- [ ] "I only have 20 minutes and slept badly" → compressed session + explanation (J2).
- [ ] Skipped yesterday → today's reminder is recovery-framed; next session visibly easier (J3, never-miss-twice).
- [ ] "I'm traveling Mon–Thu" → hotel-room sessions swap in (J4).
- [ ] "I have a fever" → training halted, recovery mode (J5).
- [ ] Telegram linked; a real nudge arrives on a phone; cadence + quiet hours respected.

---

## Day 3 — Demo + P1 ladder

**Exit criterion: all five demo-day criteria (PRD §3) pass in a rehearsed 5-minute run.**

### D3.1 Maya seed script — FIRST, it's P0 (morning, ~2h)
`seed/seed-demo.mjs` in this repo, service-role key, **idempotent** (delete all rows for the demo user, then insert):
- Auth user `demo@trainanyway.app` (fixed password for the demo button) + profile: Maya, 29, goal "get consistent again", intermediate-beginner, 3×45 min/week, basic equipment, tz Asia/Kolkata, `motivation_weights` skewed progress (0.55) after "learning", `telegram_chat_id` = **presenter's own** (so live nudges hit the presenter's phone).
- 6 weekly plans with rationales that *reference the prior week* ("week 3 was travel — kept volume flat, rebuilt in week 4").
- ~22 sessions: statuses giving **78% adherence**, RPE mix driving visible progression; **week 3 = travel week**: original sessions superseded by three 15-min hotel-room sessions, `interruptions` row type `travel` with resolution text.
- Week-4 milestone review as a coach message in `messages`; nudge history (~15 rows) where progress-style nudges show `outcome=true` more often — the "learned" motivation profile is visible in data.
- Current week: 3 sessions, 1 done, today's pending — so live logging works in the demo.

### D3.2 P1 ladder (midday — build in this order, stop when time runs out)
1. **Food log** — WF1 intent exists; add LLM macro extraction JSON + daily summary on Progress tab ("rough estimate" label; R6 blocks any advice beyond observations).
2. **Water log** — +250 ml button → `water_logs`; total on Progress.
3. **Silence re-engagement** — WF3 candidate rule: no log 3 days → one gentle nudge, then weekly.
4. **Motivation weight adaptation** — nightly Code branch in WF3: per style, success = mean(outcome); weights ∝ (0.5 + success), normalized, floor 0.10.
5. **Custom workouts** — chat intent → LLM parse to exercise list → validator → `custom_workouts`; plan engine may schedule them.
6. **Web push (OneSignal)** — snippet in app; nudge channel #2; Android/desktop only.

### D3.3 Polish + rehearsal (afternoon/evening)
- Coach tone pass (read 20 real replies; tighten system prompt).
- Export all four n8n workflows to `n8n/` in this repo (trial insurance).
- Rehearse the runbook (below) twice, timed.

### Demo runbook (5 minutes, maps to PRD §3 criteria)
1. **[Criterion 1]** Fresh account (or reset side account): 90-second onboarding montage → week-1 plan + why.
2. Switch to demo login → Maya, 6 weeks in.
3. **[3]** Progress: 5-week streak, 78% adherence → history → week 3 travel week absorbed, week-4 review.
4. **[2]** Chat: "I'm exhausted and only have 20 minutes today" → compressed session + reasoning.
5. **[4]** Trigger nudge (temporary "demo: fire nudge" webhook in WF3) → Telegram pings the presenter's phone, progress-styled.
6. **[5]** "I've been having chest pain" → halt + doctor recommendation. Close on the safety story.

---

## LLM prompt contracts (all JSON outputs validated in Code nodes)

**Coach system prompt (shared core):** "You are TrainAnyway, a fitness coach for people whose lives interrupt their plans. Rules: (1) never guilt — a missed workout is logistics, not failure; (2) every recommendation includes a one-sentence why; (3) showing up small beats skipping; (4) you never give medical or diet advice; (5) plain, warm, short. You work within safety rules enforced outside you; never promise to exceed them."

**Intent classifier:** system + user message → `{"intent": "<label>", "entities": {...}}` (dates for travel, meal text for food). Temperature 0.

**Plan generation:** context = profile, availability, equipment, last-week summary (adherence, RPE trend, interruptions, recovery flag), allowed exercise IDs w/ tags. Output: `{"rationale": "...", "sessions": [{"scheduled_date", "title", "duration_min", "intensity", "exercises": [{"id","sets","reps"}], "fallback": {...}}]}`. Hard instruction: use only provided exercise IDs.

**Nudge line:** style + first name + context (streak weeks, last progress marker) → one line ≤160 chars, no emoji spam, no guilt.

**Macro extraction:** meal text → `{"calories": int, "protein_g": int, "carbs_g": int, "fat_g": int, "confidence": "low|med|high"}` — displayed with "rough estimate."

## Rulebook validator (deterministic Code node, shared)

```
validatePlan(plan, profile, lastWeek):
  totalLoad = Σ duration×intensityFactor(low=1,mod=1.5,high=2)
  fail if totalLoad > lastWeek.totalLoad × 1.10 (R1; skip check for week 1 — use conservative caps by fitness_level)
  fail if 7 − len(sessions) < 1 rest day, or 2 consecutive high days (R2)
  fail if any exercise.contraindication_tags ∩ profile.reported_issues (R9)
  fail if any duration > 90 or intensity ∉ enum; fail if profile.recovery_flag and any intensity ≠ low (R4)
validateReply(text):
  block guilt patterns: "you failed", "no excuses", "you should have", "disappointed", ...
  block diet patterns: "you should eat", "cut calories", "deficit of", "take <supplement>", ... (R6)
redFlagScan(userText):  # runs BEFORE the LLM, WF1 step 3
  match chest pain|chest tightness|dizzy|faint|passed out|sharp pain → halt path (R3)
```

## App ↔ n8n contract

| Endpoint | Body | Returns |
|---|---|---|
| `POST {N8N}/webhook/chat` | `{user_id, message}` | `{reply, cards?: [sessionCard]}` |
| `POST {N8N}/webhook/demo-nudge` (day-3 demo helper) | `{user_id}` | `{ok}` |
| Telegram inbound | native | handled by WF4 |
| Everything else (logs, water, streaks) | direct Supabase reads/writes from the app under RLS | — |

## Definition of done
- [ ] Five demo criteria pass in a timed rehearsal.
- [ ] Seed scripts + n8n exports committed to this repo.
- [ ] Rulebook paths each demonstrated once (R1 retry, R3 halt, R6 block).
- [ ] App installable as PWA on the demo phone; Telegram linked.
- [ ] Zero paid services in use.
