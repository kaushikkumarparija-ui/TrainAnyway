# TrainAnyway — Product Requirements Document

**Version:** 1.0
**Date:** 4 July 2026
**Status:** Ready for implementation planning
**Source:** [ideation.md](ideation.md) (finalized 4 July 2026)
**Build window:** 3 days
**Cost constraint:** ₹0 — free tiers only

---

## 1. Product summary

TrainAnyway is a chat-based AI fitness coach that keeps inconsistent people training over 8–12 weeks. It assumes life *will* interrupt the plan — travel, fatigue, illness, chaos — and is built around recovering from interruptions instead of punishing them. It plans one week at a time, adapts to what actually happened, learns what kind of motivation works for each person, and reaches out proactively via Telegram and push. Success is the user still showing up in week 10, even if weeks 3 and 7 were a mess.

## 2. Goals and non-goals

### Goals
- **G1:** A user with zero history gets a safe, personalized week-1 plan from a ~5-minute chat onboarding.
- **G2:** The weekly plan visibly adapts to what actually happened (missed sessions, RPE feedback, interruptions).
- **G3:** Interruptions (missed day, travel, fatigue, illness) get a specific, safe, guilt-free response.
- **G4:** Nudges are personalized in style and content, delivered outside the app, and respect quiet hours.
- **G5:** Every recommendation carries a "why."
- **G6:** The full adaptive loop is demoable in a 5-minute session (via seeded demo mode).

### Non-goals (this build)
- Nutrition coaching or diet prescriptions (logging only).
- Medical or physiotherapy advice of any kind.
- Social features, leaderboards, marketplace content.
- Native apps, wearables, WhatsApp, voice (roadmap).
- Monetization.

## 3. Success metrics

**Product north star (post-launch):** weekly adherence rate (completed ÷ planned sessions) and weeks active. Streaks are week-based (≥N sessions/week), never daily.

**Demo-day success criteria (what a judge must be able to see in 5 minutes):**
1. Cold-start onboarding produces a plan with rationale.
2. Reporting "I'm exhausted today" produces a visibly adjusted session with an explanation.
3. The seeded demo user's history shows a travel week that was absorbed, not "failed."
4. A Telegram nudge arrives on a real phone, in a personalized style.
5. The safety gate: reporting chest pain halts coaching and recommends a doctor.

## 4. Primary persona

**Rohan, 27, software engineer.** Joins a gym every January and quits by March. Knows roughly what to do; fails when a release week eats his evenings and the app's plan marches on without him. Two missed days become "I've ruined it," which becomes quitting. He needs a coach that shrinks the plan when life shrinks his time, and tells him that showing up badly beats not showing up.

Secondary: beginners intimidated by fixed programs; frequent travelers.

## 5. Scope and prioritization

A 3-day build demands a hard cut line. **P0 = demo dies without it. P1 = build on day 3 if on schedule. P2 = roadmap slide.**

| Priority | Features |
|---|---|
| **P0** | Chat onboarding + PAR-Q gate · weekly plan engine with rationale · workout log (done/partial/skipped + RPE) · daily trade-off check-in · interruption handler (chat-reported) · safety rulebook validator · Telegram nudges + linking · week-based streak + plan view · demo mode with seeded user · exercise library (seeded) · motivation style asked at onboarding + nudge-outcome write path |
| **P1** | Food log (chat → calories + macros) · water log · custom workouts · web push (OneSignal) · motivation weight *adaptation* (using the P0 write path) · silence-triggered re-engagement |
| **P2** | WhatsApp · voice (Web Speech API) · wearables · photo meal logging · post-week-12 maintenance · milestone reviews beyond the seeded week-4 example |

## 6. User journeys

**J1 — Cold start (day 1 of use):** Sign up → coach chat asks ~7 questions conversationally (goal, fitness level, days/time available, equipment/location, body type, what made them quit before, what's kept them going) → PAR-Q safety screen → if flagged, hard stop with doctor recommendation; else plan for *this week only* appears with a one-paragraph "why this plan."

**J2 — A normal day:** Morning nudge (their style) → optional trade-off check-in ("30 min, low energy") → coach compresses the session and says why → user taps *done* + RPE → coach acknowledges, adjusts next session if needed.

**J3 — Missed day:** No log by evening → next morning, recovery-framed nudge ("no big deal — here's how we adjust") → *never-miss-twice*: the next session is made deliberately easy to hit. No guilt language, ever.

**J4 — Travel week:** User types "I'm traveling Mon–Thu" → interruption handler swaps in equipment-free 10–20 min hotel-room sessions, keeps the weekly streak achievable, explains the trade-off.

**J5 — Illness:** "I have a fever" → rulebook halts training, coach switches to recovery mode, resumes with a deliberately lighter week and explains why intensity dropped.

**J6 — Demo (judges):** One-tap demo login → seeded user 6 weeks in → judge scrolls history (travel week absorbed, week-4 review, adherence 78%) → judge triggers J2/J3/J5 live → Telegram nudge fires to the presenter's phone.

## 7. Functional requirements

### FR-1 Onboarding & safety gate (P0)
- Conversational intake in chat; one question per turn; ~7 questions; answers stored in profile.
- PAR-Q-style screen: chest pain, dizziness/fainting, bone/joint problems, prescribed medication, pregnancy, other diagnosed conditions. Any "yes" → hard gate: no plan generated, doctor recommendation shown, other features locked except chat.
- Motivation seeding: "what's kept you going before / what made you quit?" maps to an initial style weighting (streak / progress / encouragement / accountability).
- Timezone captured automatically from device; quiet hours default 21:30–07:30 local, user-adjustable in chat.
- **Acceptance:** new user reaches a validated week-1 plan in ≤ 5 minutes; a PAR-Q "yes" never reaches a plan.

### FR-2 Chat coach (P0)
- Single chat thread; the coach handles onboarding, check-ins, logging by text, interruptions, and questions.
- Every plan change or recommendation includes a short "why."
- All coach output passes through the rulebook validator (FR-13) before display.
- Chat history persisted per user.

### FR-3 Weekly plan engine (P0)
- Generates the *coming week only*: 2–5 sessions based on availability; each session = title, day, duration, intensity, exercise list (from the library, FR-11), plus a **10-minute fallback version** (minimum viable workout).
- Regenerates every Sunday evening (user TZ) using: last week's logs, RPE trend, interruptions, adherence. Week 1 is explicitly calibration (conservative, learning-oriented).
- Rationale stored and shown with the plan.
- Implementation intentions: on plan delivery, the coach asks when/where for each session; answers stored on the session.
- **Acceptance:** two consecutive weeks for the demo user are visibly different, and the rationale references last week's actual events.

### FR-4 Daily trade-off check-in (P0)
- User can state time/energy in chat ("20 min, slept badly"); coach responds with a same-day session adjustment reasoning about effort vs. time vs. recovery explicitly.
- Adjustment never exceeds rulebook caps; fallback version offered when time < 15 min.

### FR-5 Workout logging (P0)
- One-tap on the session card: **done / partial / skipped**, then RPE: **too easy / just right / too hard**, optional free-text note. Also loggable by chat.
- Logs drive FR-3 and the streak (FR-12).

### FR-6 Interruption handler (P0)
- Chat-reported intents: missed day, travel (with dates), fatigue, illness. Each has a defined, rule-checked response path (J3–J5). Illness always → halt + recovery mode; red-flag symptoms → FR-13 hard stop.
- Silence detection (P1): no log for 3 days → one re-engagement nudge, then weekly cadence; never guilt.

### FR-7 Nudge engine (P0)
- Types: workout reminder, plan-ready, celebration, log reminder (P1), re-engagement (P1).
- Style chosen from the user's motivation weights; content is an LLM-written line ≤ 160 chars, validated for tone (no guilt) by the rulebook.
- Cadence rules: max 2/day, ≥ 4h apart, quiet hours enforced, skip if today's session already logged.
- **Outcome tracking (write path, P0):** every nudge row records whether a workout was logged within 6h. Weight adaptation from these rows is P1.

### FR-8 Telegram channel (P0)
- Linking: in-app "Connect Telegram" → deep link `t.me/<bot>?start=<one-time-token>` → bot's `/start` webhook matches the token to the user and stores `chat_id`.
- Nudges delivered as bot messages; user replies in Telegram are answered by the same chat agent (best effort — reply handling can degrade to "open the app" if time runs out).

### FR-9 Web push (P1)
- OneSignal free tier; permission prompt after first completed workout (not on first load); same nudge pipeline, different channel.

### FR-10 Food & water logging (P1)
- Meal in free text → LLM extracts calories, protein, carbs, fats → stored, shown as a daily summary; explicitly labeled "rough estimate."
- Coach uses it as context only ("under-eating on training days"), **never** prescriptions — enforced by rulebook.
- Water: one-tap +250 ml, daily total on progress view.

### FR-11 Exercise library (P0)
- Supabase table seeded from **free-exercise-db** (GitHub, open license): name, muscle group, equipment, difficulty, instructions, image/GIF URL, contraindication tags.
- Plans reference library rows only — the LLM selects exercise IDs, not free-typed names.
- Custom workouts (P1): user-defined exercise lists, validated by the rulebook, schedulable by the plan engine.

### FR-12 Progress view & streaks (P0)
- This week's sessions with status; **week-based streak** (weeks with ≥2 completed sessions); adherence %; simple history list. No daily-streak UI anywhere.

### FR-13 Safety rulebook (P0) — deterministic, code not prompts
- R1: weekly volume/intensity increase capped at ~10%.
- R2: ≥1 full rest day per week, always.
- R3: red-flag symptoms (chest pain, dizziness, fainting, sharp joint pain) → halt coaching, recommend doctor, log the event.
- R4: illness → no training prescriptions until user reports recovery; restart at reduced intensity.
- R5: PAR-Q "yes" → hard gate (FR-1).
- R6: nutrition = observe/log only; diet, deficit, or supplement prescriptions are blocked outputs.
- R7: quiet hours + nudge cadence caps (FR-7).
- R8: every plan/session/adjustment — AI or user-created — passes through this validator before persisting.
- R9: exercises with contraindication tags matching the user's reported issues are excluded from selection.
- Implemented as a deterministic n8n Code node (or Supabase edge function) — **not** LLM instructions.

### FR-14 Demo mode (P0)
- Seeded user ("Maya", 6 weeks in): full history including an absorbed travel week (week 3), a week-4 milestone review, learned motivation profile (progress-style), 78% adherence, week-based streak of 5.
- One-tap demo login on the auth screen (fixed credentials on a seeded account).
- Seed script is idempotent (re-run to reset the demo).

## 8. Architecture

```
Lovable PWA (chat UI, plan/progress views, auth)
   │  Supabase JS client ──────────► Supabase (Postgres + Auth + RLS)
   │                                      ▲
   │  HTTPS webhook (user_id, message)    │ service-role key
   ▼                                      │
n8n cloud (trial, activated build day 1)──┘
   ├─ WF1  Chat agent: webhook → load context → LLM → rulebook validator → reply + DB writes
   ├─ WF2  Plan engine: Sunday cron (per-TZ) → build week → validate → store → plan-ready nudge
   ├─ WF3  Nudge engine: 30-min cron → due nudges (cadence/quiet-hour rules) → style pick → LLM line → Telegram/push → outcome row
   └─ WF4  Telegram webhook: /start linking + inbound replies → WF1
LLM: Groq free tier (primary) with Gemini free tier fallback
```

- The app never calls the LLM directly; all reasoning goes through n8n so the rulebook sits in one place.
- n8n holds the Supabase service-role key; the PWA uses the anon key with RLS (rows scoped to `auth.uid()`).
- Fallback if trial/latency misbehaves: local Docker n8n with the same exported workflows.

## 9. Data model (Supabase)

| Table | Key fields |
|---|---|
| `profiles` | user_id (auth FK), name, tz, goal, fitness_level, body_type, availability, equipment, quit_reasons, motivation_weights (jsonb), quiet_hours, telegram_chat_id, par_q_status, created_at |
| `plans` | id, user_id, week_start, status, rationale, created_at |
| `sessions` | id, plan_id, user_id, scheduled_date, title, duration_min, intensity, exercise_ids (jsonb), fallback (jsonb), when_where, status (planned/done/partial/skipped), rpe, note, completed_at |
| `exercises` | id, name, muscle_group, equipment, difficulty, instructions, image_url, contraindication_tags |
| `custom_workouts` | id, user_id, name, exercise_list (jsonb), validated, created_at |
| `messages` | id, user_id, role, content, created_at |
| `interruptions` | id, user_id, type (missed/travel/fatigue/illness/red_flag), details (jsonb), reported_at, resolution |
| `nudges` | id, user_id, type, channel, style, content, sent_at, outcome (worked_out_6h bool), outcome_at |
| `food_logs` | id, user_id, description, calories, protein_g, carbs_g, fat_g, logged_at |
| `water_logs` | id, user_id, amount_ml, logged_at |

`nudges.style` × `outcome` is the motivation-learning signal; `motivation_weights` is updated from it (P1).

## 10. Resolved design decisions

| Open question (ideation §12) | Decision |
|---|---|
| Product name | **TrainAnyway** |
| Telegram linking | Deep link `t.me/<bot>?start=<one-time-token>`; webhook maps token → user, stores chat_id |
| Timezone | Auto-captured from device at signup (`Intl.DateTimeFormat().resolvedOptions().timeZone`); stored on profile; all crons and quiet hours computed per user TZ |
| Meal input | Text-only for MVP; photo logging is P2 |
| Auth | Supabase email magic link, plus a one-tap demo login (fixed seeded account) for judges |
| RPE/check-in fields | status (done/partial/skipped) + RPE (too easy / just right / too hard) + optional note |
| n8n trial timing | 3-day build ≪ 14-day trial → activate cloud trial on build day 1; local Docker export as insurance |

## 11. 3-day build plan

**Day 1 — Foundation.** Supabase project: schema (§9), RLS, seed `exercises` from free-exercise-db, auth. Lovable: app shell — auth screen (incl. demo login), chat UI, plan view, progress view. n8n: activate trial, WF1 chat agent with onboarding flow + PAR-Q gate + rulebook validator v1. *Exit criterion: a new user can onboard and receive a validated week-1 plan.*

**Day 2 — The loop.** WF2 plan engine (regeneration with rationale), workout logging + RPE, trade-off check-in, interruption handler (missed/travel/fatigue/illness paths), Telegram bot + linking + WF3 nudge engine with cadence rules and outcome write path. *Exit criterion: J2–J5 all work end-to-end; a Telegram nudge lands on a real phone.*

**Day 3 — Context + demo.** Demo seed script (Maya, 6 weeks) — **do this first, it's P0**. Then P1 in order: food log w/ macro extraction, water log, silence re-engagement, motivation weight adaptation, custom workouts, web push. Afternoon: polish, tone pass on coach prompts, rehearse the 5-minute demo (J6), export n8n workflows as backup. *Exit criterion: demo-day success criteria 1–5 (§3) all pass.*

**Standing rule:** anything slipping gets demoted to P1/P2 — the demo script (§3) is the only contract.

## 12. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Lovable free-tier message limits burn out mid-build | Front-load all UI generation into day 1 with few, well-planned prompts; hand-edit after |
| LLM free-tier rate limits during demo | Groq primary + Gemini fallback chain in WF1 (pattern already proven in a previous project); cache the demo user's plan |
| Telegram webhook needs a public URL | n8n cloud provides one natively (this is why cloud > local for the build) |
| iOS web push limitations | Telegram is the demo channel; push is P1 and demoed on Android/desktop only |
| Onboarding chat rambles (LLM asks too much) | Scripted question sequence with the LLM only phrasing, not deciding, the questions |
| Scope blows the 3 days | §11 standing rule; P0 list is the only commitment |
| n8n trial ends before a later re-demo | Workflows exported day 3; local Docker fallback documented |

## 13. Out of scope (roadmap slide)

WhatsApp channel (template-constrained design documented in ideation §11), voice via Web Speech API, wearables, photo meal logging, post-week-12 maintenance mode, adaptive milestone reviews beyond the seeded example.

---

*Next step: implementation plan (task-level breakdown of §11, with the Lovable prompt plan, n8n workflow specs, and the seed scripts).*
