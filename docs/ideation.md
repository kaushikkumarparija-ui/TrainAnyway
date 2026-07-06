# AI Fitness Coach for Inconsistent Users — Final Ideation

**Status:** Finalized — next step is the PRD
**Date:** 4 July 2026
**Constraint:** Built entirely on free tiers (₹0 total cost)

---

## 1. The problem, in plain words

Most people don't quit the gym because they don't know what to do. They quit because life gets in the way — a busy week at work, a trip, feeling run down, getting sick. Regular fitness apps hand you a fixed 12-week plan and expect you to follow it no matter what. The moment real life interrupts that plan, people fall behind, feel like they've "failed," and give up.

The real problem isn't knowledge. It's staying consistent when life keeps changing.

## 2. Positioning

An AI coach you talk to that **assumes life will interrupt your plan**, and is built around recovering from that — not punishing it. Success is the user still showing up in week 10, even if weeks 3 and 7 were a mess.

Every feature below is either the core coaching loop or context that feeds it. Nothing is a standalone tracker feature — the product is a coach, not a logbook.

The experience is a **mobile-first PWA** (works responsively on desktop too), with all interaction happening through chat.

## 3. The core loop

- **Cold start:** a short conversation, not a form — goal, fitness level, available time, body type, and what made the user quit before. Includes a PAR-Q-style safety screen (chest pain, dizziness, injuries, medical conditions) with a hard "see a doctor first" gate.
- **Week 1 is calibration:** the coach is learning fit, not optimizing — did the workout fit the day, was it too easy or too hard, how did the body respond.
- **Weekly plan engine:** rebuilds only the coming week, based on what actually happened last week — never a fixed 12-week script.
- **Daily trade-off check-in:** "How much time and energy do you have today?" The coach reasons about effort vs. time vs. recovery out loud — *"You've got 20 minutes and slept badly, so here's a compressed low-intensity version; pushing hard today costs you tomorrow's session."*
- **Interruption handler:** specific, safety-checked responses for missed days, travel, fatigue, and illness — reported by the user in chat, or inferred from silence (no logs for a few days triggers a gentle re-engagement flow, never a guilt reset).
- **Explanations always:** every recommendation says *why*, so it feels like coaching, not a black box.
- **Milestone reviews** at weeks 4, 8, and 12: the bigger picture — what's working, what's changed, what's next.

## 4. Behavioral mechanics

- **Minimum viable workout:** every session has a 10-minute fallback version. "No time" becomes "do the small version," not "skip."
- **Never miss twice:** after one missed session, the coach's priority is making the *next* one easy to hit.
- **Implementation intentions:** during weekly planning, the coach asks "when and where will you do Tuesday's session?" — stating a concrete when/where measurably improves follow-through.
- **Week-based streaks:** a streak counts weeks with ≥N completed sessions, not perfect days. Daily streaks are the guilt mechanic this product rejects.

## 5. What the coach senses (data capture)

- **Workout log:** one-tap *done / partial / skipped*, plus "how hard did that feel?" (RPE: too easy / just right / too hard). This is the signal the plan engine runs on.
- **Food log:** the user describes a meal in chat; the LLM auto-extracts **calories and macros (protein, carbs, fats)**. No vitamins or micronutrients (LLM estimates of those are unreliable). Used as coaching context — *"you've been under-eating on training days, which might explain the low energy"* — never as diet prescription.
- **Water intake:** one-tap logging with a gentle nudge type.
- **Custom workouts:** users can create their own workouts; these pass through the same safety rulebook as AI-generated plans and get woven into the weekly plan, not siloed.
- **Exercise library:** a structured Supabase table (name, muscle group, equipment, difficulty, contraindications, demo image/GIF) seeded from **free-exercise-db / wger** (free, open-licensed). Plans reference validated exercises with visual demos — no AI-generated visuals, no freestyled exercise names.

## 6. Nudge engine and channels

**Nudge types:** workout reminder, log reminder, re-engagement after silence, celebration, plan-ready.

**Motivation learning (the differentiator):**
1. Ask directly at onboarding — "what's kept you going before? what made you quit?" — to pick a starting style.
2. Refine by tracking nudge → outcome: did the user work out within N hours of a streak-style nudge vs. a progress-style nudge? Weights shift toward what actually works for this person.

**Channels:**
- **PWA web push** (default) — free via OneSignal free tier / Web Push API. Works on Android; on iOS when installed to the home screen (16.4+).
- **Telegram bot** (optional, more personal) — completely free API, no message templates, no approval process, fully AI-written short catchy lines.

Quiet hours are enforced by the rulebook so nudges never feel naggy.

## 7. Safety (deterministic, outside the AI)

A hand-coded rulebook the AI works *within* — hard boundaries, not suggestions:

- Weekly intensity increase caps and mandatory rest days.
- Red-flag symptoms (chest pain, dizziness, sharp pain) halt coaching and recommend a doctor.
- PAR-Q-style screening at onboarding with a hard gate.
- Nutrition boundary: the coach logs and observes, but never prescribes diets, deficits, or supplements.
- Quiet hours for nudges.
- Every plan — AI-generated or user-created — passes **through** the rule validator before reaching the user.
- No health-condition inference from datasets or ML. Medical risk is handled by screening + deterministic rules only.

## 8. How it's built (stack and cost)

| Layer | Tool | Cost |
|---|---|---|
| Frontend (mobile-first PWA: chat + weekly plan + progress) | Lovable | Free tier |
| Orchestration brain (3 sub-workflows: plan engine, interruption handler, nudge engine) | n8n | 14-day cloud trial, timed to build phase; local Docker as fallback |
| Database (profiles, workout history, motivation profile, logs, exercise library) | Supabase | Free tier |
| LLM | Gemini / Groq | Free tiers |
| Push notifications | OneSignal / Web Push API | Free tier |
| Outreach channel | Telegram Bot API | Free |
| Exercise library seed | free-exercise-db (GitHub) / wger | Free, open-licensed |

**Total cost: ₹0.**

Note on n8n: the trial clock starts at account activation, so the cloud account is created only when the build phase begins. Workflows export/import between cloud and local Docker, so the fallback is lossless.

## 9. Success metrics and demo plan

- **North-star metrics:** weekly adherence rate (completed ÷ planned sessions) and weeks active — consistency over perfection, measured.
- **Demo mode ships from day one:** a seeded demo user ~6 weeks in, with an interruption already handled and a visible plan adaptation — so the adaptive loop is showable without waiting 8 weeks.

## 10. What makes this different

| Normal fitness app | This coach |
|---|---|
| One fixed plan for 12 weeks | A plan that re-forms every week based on what actually happened |
| Assumes you'll follow it perfectly | Assumes you won't, and has a plan for that |
| Generic motivational messages | Learns what kind of motivation works for *you* |
| "You missed a workout" (guilt) | "Here's how we adjust, no big deal" (recovery) |
| Tells you what to do | Tells you what to do *and why* |
| Waits for you to open the app | Reaches out with short, catchy nudges via push and Telegram |
| Daily streaks that shatter | Week-based streaks that forgive |

## 11. Explicitly out of MVP (roadmap)

- **WhatsApp channel** — requires Meta Business verification, pre-approved templates, and paid business-initiated messages. The template-constrained design is documented for the roadmap.
- **Voice interaction** — Web Speech API (free, browser-native) as a stretch goal only.
- **Wearable integrations.**
- **Post-week-12 maintenance mode.**

## 12. Open PRD-level questions

- Telegram opt-in/linking flow.
- Timezone handling for nudges and quiet hours.
- Meal input format (text-only first; photo later?).
- Supabase auth flow.
- Exact fields captured by the RPE/check-in.
- n8n trial timeline mapped against build dates.
- Product name.

## 13. Process

Stepwise: **final ideation (this document) → PRD → implementation plan → build.**
