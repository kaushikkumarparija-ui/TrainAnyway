# TrainAnyway

Chat-based AI fitness coach for inconsistent users — keeps people training over 8–12 weeks by adapting to interruptions (travel, fatigue, illness) instead of punishing them. Built on free tiers only.

## Read first, in order
1. `docs/ideation.md` — finalized concept and scope decisions
2. `docs/prd.md` — PRD v1.0: requirements (FR-1…14), safety rules (R1–R9), data model, 3-day build plan
3. `docs/implementation-plan.md` — executable task breakdown, SQL migration, n8n workflow specs, LLM prompt contracts, demo seed spec

## Stack
Lovable-built React PWA (separate repo `trainanyway-app`, synced via Lovable GitHub integration — this repo holds docs/SQL/seeds/n8n exports) · n8n cloud (orchestration: WF1 chat agent, WF2 plan engine, WF3 nudge engine, WF4 Telegram) · Supabase (Postgres + Auth + RLS) · Groq LLM with Gemini fallback · Telegram bot + web push nudges.

## Invariants — do not violate
- **Safety rules are deterministic code (n8n Code nodes), never LLM prompt instructions.** Red-flag symptom scan runs BEFORE any LLM call.
- The frontend never calls the LLM directly; all reasoning goes through n8n webhooks.
- The LLM selects exercises by ID from the seeded `exercises` table only — never free-typed exercise names.
- Streaks are week-based (≥2 completed sessions/week). No daily-streak UI or logic anywhere.
- No guilt language in any coach output or nudge (validator blocklist). No diet/medical advice — food logs are observed context only.
- Everything must run on free tiers. No paid APIs, no paid hosting.

## Process
Scope is governed by PRD §5 (P0/P1/P2) and the demo contract in PRD §3 — five judge-visible criteria. Anything slipping the 3-day window gets demoted, never the demo.
