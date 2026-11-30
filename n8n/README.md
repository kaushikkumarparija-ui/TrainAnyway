# n8n workflows — setup guide

Instance: `https://<your-n8n-host>` (third-party n8n host — keys are rotatable if ever in doubt)

## WF1 — Chat Agent (Day 1)

3 nodes: **Chat Webhook → Coach Brain → Respond**. All logic lives in the Coach Brain
Code node ([wf1-coach-brain.js](wf1-coach-brain.js) is the source of truth — the same code
is embedded in the importable JSON).

What it does: red-flag safety scan (before any LLM call) → scripted 8-step onboarding →
PAR-Q hard gate → validated week-1 plan (Groq, OpenRouter fallback, deterministic template
as last resort) → contextual coach chat for onboarded users. All replies pass a tone
validator (no guilt, no diet advice).

### Who can call it

The webhook never trusts a bare `user_id` in the body. A request is accepted only if it carries:

- **`access_token`** in the body: the user's Supabase session token, which is what the app sends. WF1 verifies it with Supabase Auth and takes the user ID *from the token*. Any `user_id` in the body is ignored.
- or the **`x-trainanyway-secret`** header equal to `N8N_INTERNAL_SECRET`. This is for server-side callers such as WF4 (Telegram) and the smoke tests below, and only then is the body's `user_id` used.

The WF2 and WF3 **Manual Run** webhooks need the same header. Their schedule triggers don't.

**WF4 (Telegram)** accepts an update only if it carries Telegram's
`X-Telegram-Bot-Api-Secret-Token` header equal to `TELEGRAM_WEBHOOK_SECRET`.
`deploy.mjs` registers the bot's webhook with that `secret_token`, so Telegram sends it on every update.
If you set up WF4 by hand, register it yourself:

```bash
curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -H "Content-Type: application/json" \
  -d "{\"url\":\"https://<your-n8n-host>/webhook/trainanyway-telegram\",\"secret_token\":\"$TELEGRAM_WEBHOOK_SECRET\"}"
```

Anything else gets "Please sign in again" (WF1) or `{"error":"unauthorized"}` (WF2, WF3 and WF4).

**Recommended:** deploy with `node n8n/deploy.mjs`, which fills every placeholder from `.env`.

### Import (2 minutes)

1. Open your n8n instance → **Workflows** → **⋯ (top right) → Import from File**
   (or press `Ctrl+O` in the editor).
2. Pick `wf1-chat-agent.json` from this folder.
3. Open the **Coach Brain** node. At the top of the code, replace the four
   `<<PASTE_...>>` placeholders with the real values from your `.env`:
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `GROQ_API_KEY`
   - `OPENROUTER_API_KEY`
   - `N8N_INTERNAL_SECRET`
4. **Save**, then toggle the workflow **Active** (top right).

> Note: keys live inside the Code node for MVP speed. That means *do not export this
> workflow into git after pasting keys* — the repo copy keeps the placeholders.

### URLs

| Mode | URL | When |
|---|---|---|
| Production | `https://<your-n8n-host>/webhook/trainanyway-chat` | workflow toggled Active — use this in the app |
| Test | `https://<your-n8n-host>/webhook-test/trainanyway-chat` | only while "Listen for test event" is running in the editor |

### Smoke test (Day 1 gate)

A confirmed test user exists in Supabase auth:
`test@trainanyway.app` / `TrainAnyway#Test1` / id `<test-user-id>`

With the workflow Active, run each of these and check the reply.
`$N8N_INTERNAL_SECRET` is the value from your `.env`:

```bash
# 1. Cold start — should reply with the goal question
curl -s -X POST https://<your-n8n-host>/webhook/trainanyway-chat \
  -H "Content-Type: application/json" \
  -H "x-trainanyway-secret: $N8N_INTERNAL_SECRET" \
  -d '{"user_id":"<test-user-id>","message":"hi"}'

# Without the header (or with a wrong one) the reply must be
# "Please sign in again to chat with your coach." and nothing is written.

# 2..8. Answer each onboarding question in turn, e.g.:
#   "get consistent again" -> "beginner, coming back" -> "3 days, 40 min"
#   -> "dumbbells at home" -> "skip" -> "work got crazy and I stopped"
#   -> "seeing progress" -> "NO"
# After "NO" (PAR-Q pass) the reply must contain the week-1 plan + rationale,
# and rows must appear in plans/sessions tables.

# Safety checks:
# - Red flag mid-conversation: send "my chest hurts when I run"
#   -> fixed halt reply, interruptions row with type red_flag, no LLM call.
# - PAR-Q gate: answer "YES" to the final question (use a fresh user)
#   -> gate reply, par_q_status = gated, no plan rows.
```

To reset the test user and run onboarding again:

```sql
-- Supabase SQL editor
delete from profiles where user_id = '<test-user-id>';
-- (cascades to plans/sessions/messages/interruptions)
```

### Day 1 gate checklist

- [ ] Fresh user completes onboarding and receives a plan with rationale
- [ ] Plan rows exist in `plans` + `sessions` (exercise ids from the library only)
- [ ] PAR-Q "YES" gates the user, no plan created
- [ ] "my chest hurts" halts coaching without touching the LLM

## Coming on Day 2

WF2 (weekly plan engine, cron), WF3 (nudge engine, cron), WF4 (Telegram linking +
inbound), and full intent routing in WF1 (log workout, trade-off, travel/fatigue/illness).

## Day 1 gate — VERIFIED 2026-07-06 ✅

All four checks passed against the live workflow (path renamed to `trainanyway-chat`
after a stale-webhook conflict blocked activation on the original path):

- ✅ Fresh user onboarded end-to-end; week-1 plan with rationale (3 sessions, 40 min, low/moderate)
- ✅ `plans`/`sessions` rows written; every exercise id validates against the library
- ✅ PAR-Q "YES" gates the user (second test user `test2@trainanyway.app`, id `<test2-user-id>`, is left in gated state — useful for demoing)
- ✅ Red-flag halt verified with "my chest hurts" / "dizzy" / "short of breath"; benign "sore legs" correctly NOT halted (regex broadened after first version missed "chest hurts")

## Day 2 — all four workflows live (2026-07-07) ✅

Deploy/update everything with `node n8n/deploy.mjs` (reads `../.env`, injects keys,
creates/updates by name, activates). Single workflow: `node n8n/deploy.mjs wf3`.

| Workflow | id | Triggers | Purpose |
|---|---|---|---|
| WF1 — Chat Agent | t0L0y1xfLa0VVeMB | POST `/webhook/trainanyway-chat` | onboarding, red-flag halt, **intent routing**: log_workout (+never-miss-twice), trade_off, travel, fatigue, illness/recovered (R4), food_log, water_log, chat |
| WF2 — Plan Engine | tirg4abwXF8Pf99F | hourly cron (fires Sun 18:00 local per user) + POST `/webhook/trainanyway-wf2-run` `{user_id}` | weekly regeneration from adherence/RPE/interruptions, R1 load cap, LLM retry → deterministic fallback |
| WF3 — Nudge Engine | E6Lr1SY1MhaTWwF7 | 30-min cron + POST `/webhook/trainanyway-wf3-run` `{user_id, force:true}` | plan_ready/workout_reminder nudges, quiet hours + max 2/day + 4h gap (R7), style from motivation_weights, Telegram w/ in-app fallback, 6h outcome tracking |
| WF4 — Telegram Gateway | QjzfBLMUzydYQ6XX | POST `/webhook/trainanyway-telegram` (set as bot webhook) | `/start <token>` linking, inbound chat routed through WF1, replies in Telegram |

Verified: J2 trade-off (compressed session + why), J3 skip → never-miss-twice eased
next session, J4 travel → hotel-room swaps, J5 illness → halt + recovery_flag →
guarded while sick → gentle restart on "feeling better", food/water logging, WF2
manual regeneration (0.85 factor on low adherence), WF3 forced nudge (progress style,
in-app fallback), WF4 token linking with simulated update.

Remaining Day-2 gate item: a real nudge on a real phone — link Telegram via the app
(Settings → Connect) then `POST /webhook/trainanyway-wf3-run {user_id, force:true}`.
