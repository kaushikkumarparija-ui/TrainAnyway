# TrainAnyway — 5-minute demo runbook

Maps to the five judge-visible criteria in PRD §3. Rehearse twice, timed.

## Before the demo (5 min)

```bash
node seed/seed-demo.mjs        # resets Maya to pristine 6-weeks-in state
```

- App running (Lovable hosted URL, or `npm run dev` in train-anyway-coach) on the demo phone/laptop
- Telegram open on the presenter's phone (@<your_bot> chat visible)
- Accounts: **Maya (demo button)** `demo@trainanyway.app / TrainAnyway#Demo1` · fresh-onboarding spare `test@trainanyway.app / TrainAnyway#Test1` (reset first: delete its profile row) · PAR-Q-gated `test2@trainanyway.app`

## The script

**1. Cold start → plan with rationale** *(~90s — criterion 1)*
Sign in as the fresh account (or reset test@ and use it). Rattle through onboarding:
"get consistent again" → "coming back after a break" → "3 days, 40 min" → "dumbbells at home" → "skip" → "work travel killed it last time" → "seeing progress" → **NO**.
Point at: the plan appears with dates + a *why*, safety screen was mandatory.

**2. Switch to Maya** *(demo button)* — "this is the same product six weeks in."

**3. The consistency story** *(~60s — criterion 3)*
Progress tab: **6-week streak**, history list — point at the week of 2/3 done: "that was a work trip to Pune. The plan bent instead of breaking — hotel-room sessions, no equipment." Chat tab: scroll to the travel exchange and the **week-4 milestone review**.

**4. Live adaptation** *(~60s — criterion 2)*
In Maya's chat, type: **"I'm exhausted and only have 20 minutes today"**
→ session compresses live (20 min, low intensity, fewer exercises) with the effort-vs-recovery reasoning and an updated card.

**5. The nudge on a real phone** *(~30s — criterion 4)*
```bash
curl -X POST https://<your-n8n-host>/webhook/trainanyway-wf3-run \
  -H "Content-Type: application/json" \
  -H "x-trainanyway-secret: $N8N_INTERNAL_SECRET" \
  -d '{"user_id":"<maya-user-id>","force":true}'
```
Presenter's phone pings — a progress-styled line, because Maya's motivation weights were **learned from nudge outcomes** (show `motivation_weights`: progress 0.41 after adaptation ran on 16 outcome rows).

**6. The safety close** *(~30s — criterion 5)*
In chat: **"I've been having chest pain when I train"**
→ instant halt + doctor recommendation. Close: "that answer never touched the LLM — safety is deterministic code, not a prompt."

## One-liners to land

- "Week 3 was a travel week. Weeks 3 and 7 being a mess is the product working, not failing."
- "Streaks count weeks, not days — a daily streak is a guilt mechanic, and guilt is why people quit."
- "The nudge style isn't configured. It's learned — every nudge logs whether a workout followed within 6 hours."
- "Everything runs on free tiers. Total infrastructure cost: zero."

## If something breaks

- Coach slow/erroring → Groq rate limit; the OpenRouter fallback usually catches it, retry once.
- Nudge didn't arrive → check n8n executions for WF3; in-app fallback message will be in Maya's chat regardless.
- App dead → `node seed/seed-demo.mjs` is non-destructive to workflows; dev server: `npm run dev` in train-anyway-coach.
