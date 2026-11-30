# TrainAnyway — AI Fitness Coach (backend and docs)

**A chat-based AI fitness coach for people who keep falling off.** Most fitness apps punish missed days. TrainAnyway adapts when life gets in the way, whether that's travel, fatigue or illness, so users keep training over 8–12 weeks instead of quitting.

This repository holds the **AI and orchestration layer**: n8n workflows, the Supabase schema and seeds, and the product docs. The mobile app (React PWA) lives in **[train-anyway-coach](https://github.com/kaushikkumarparija-ui/train-anyway-coach)**.

> Built in 3 days on **free tiers only**. Total infrastructure cost: ₹0.

---

## What the coach does

- **Conversational onboarding:** 8 short questions (goal, experience, schedule, equipment, what made you stop last time, motivation), then a mandatory **PAR-Q health screen**.
- **Week-1 plan with reasoning:** a dated plan with a *why* behind it, built only from a seeded exercise library.
- **Live adaptation:** say "I'm exhausted and only have 20 minutes" and today's session shrinks on the spot (shorter, lower intensity, fewer exercises), with the reasoning shown.
- **Plans that survive interruptions:** travel weeks switch to hotel-room sessions with no equipment, so the plan bends instead of breaking.
- **Learned nudges:** reminders reach you in the app or on Telegram. Each nudge records whether a workout followed within 6 hours, and the user's *motivation weights* (progress, social, health and so on) adapt from those outcomes.
- **Telegram gateway:** you can chat with your coach from Telegram as well as the app.

## Design principles

- **Safety is code, not a prompt.** A deterministic red-flag symptom scan (chest pain, dizziness and so on) runs *before* any LLM call. On a match the coach stops and recommends a doctor, and the LLM never sees the message.
- **The LLM can't invent exercises.** It picks exercises by ID from the seeded `exercises` table and never types free-form names.
- **Streaks count weeks, not days.** Two or more sessions a week counts. A daily streak is a guilt mechanic, and guilt is why people quit.
- **No guilt language, no diet or medical advice.** Every reply passes a tone validator with a blocklist.
- **Resilient on free tiers.** Groq is the primary LLM, with OpenRouter as fallback and a deterministic template as the last resort.

## Architecture

```
React PWA (train-anyway-coach) ──► n8n webhooks ──► Groq / OpenRouter LLM
         │                              │
         └──── Supabase (Postgres + Auth + RLS) ◄┘
                                        │
                              Telegram Bot API
```

| Workflow | Role |
|---|---|
| **WF1 — Chat agent** (`n8n/wf1-*`) | safety scan → onboarding → PAR-Q gate → plan → contextual coaching, with intent routing |
| **WF2 — Plan engine** (`n8n/wf2-plan-engine.js`) | builds and adapts plans and sessions |
| **WF3 — Nudge engine** (`n8n/wf3-nudge-engine.js`) | picks the time and style of each nudge, logs outcomes, learns motivation weights |
| **WF4 — Telegram** (`n8n/wf4-telegram.js`) | two-way Telegram gateway |

## Tech stack

n8n (orchestration) · Supabase (Postgres, Auth, Row Level Security) · Groq and OpenRouter (Llama models) · Telegram Bot API · Node.js scripts · React PWA frontend built with Lovable

## Repository contents

```
docs/
├── ideation.md               concept and scope decisions
├── prd.md                    PRD v1.0: requirements, safety rules R1–R9, data model
├── implementation-plan.md    task breakdown, SQL, workflow specs, prompt contracts
└── demo-runbook.md           5-minute demo script
n8n/                          workflow code, importable JSON and deploy script
seed/
├── seed-exercises.mjs        exercise library
└── seed-demo.mjs             "Maya, six weeks in" demo account
.env.example                  every key needed (all free tiers)
```

## Setup

1. Create a Supabase project and apply the SQL from `docs/implementation-plan.md`.
2. Run `cp .env.example .env` and fill in the keys. Groq, OpenRouter and Telegram all have free tiers.
3. Run `node seed/seed-exercises.mjs`, then `node seed/seed-demo.mjs`.
4. Import the workflows into n8n by following [`n8n/README.md`](n8n/README.md).
5. Point the app's `VITE_N8N_CHAT_WEBHOOK` at the WF1 webhook.
