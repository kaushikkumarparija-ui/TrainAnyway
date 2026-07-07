// Seeds the demo user "Maya" — 6 weeks into her TrainAnyway journey.
// Idempotent: wipes and recreates all her rows. Run before every demo/rehearsal.
//
//   node seed/seed-demo.mjs
//
// Reads ../.env for SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (+ presenter's
// PRESENTER_TELEGRAM_CHAT_ID so live demo nudges land on the presenter's phone).

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  fs.readFileSync(path.join(dir, "..", ".env"), "utf8")
    .split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])
);
const URL_ = env.SUPABASE_URL;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const PRESENTER_TG = env.PRESENTER_TELEGRAM_CHAT_ID || null;

const DEMO_EMAIL = "demo@trainanyway.app";
const DEMO_PASSWORD = "TrainAnyway#Demo1";

const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
const rest = async (method, pathQ, body) => {
  const r = await fetch(`${URL_}/rest/v1/${pathQ}`, {
    method, headers: { ...H, Prefer: "return=representation" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${method} ${pathQ}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
};

// ---- 1. Ensure the auth user exists
let userId;
{
  const r = await fetch(`${URL_}/auth/v1/admin/users`, {
    method: "POST", headers: H,
    body: JSON.stringify({ email: DEMO_EMAIL, password: DEMO_PASSWORD, email_confirm: true }),
  });
  const j = await r.json();
  if (j.id) userId = j.id;
  else {
    // already exists — find it
    const list = await (await fetch(`${URL_}/auth/v1/admin/users?per_page=200`, { headers: H })).json();
    const u = (list.users || list || []).find((x) => x.email === DEMO_EMAIL);
    if (!u) throw new Error("demo user missing and uncreatable: " + JSON.stringify(j));
    userId = u.id;
  }
}
console.log("Maya user:", userId);

// ---- 2. Wipe previous seed (cascade via profiles FK)
await rest("DELETE", `profiles?user_id=eq.${userId}`);

// ---- 3. Library for real exercise ids
const lib = await rest("GET", "exercises?select=id,name,muscle_group,equipment,difficulty,image_url&limit=200");
const by = (g, eq) => lib.filter((e) => e.muscle_group === g && (eq ? e.equipment === eq : true));
const pick = (groups, eq) => groups.map((g) => (by(g, eq)[0] || by(g)[0])).filter(Boolean);
const refs = (exs, sets = 3, reps = "10-12") => exs.map((e) => ({ id: e.id, sets, reps }));
const fb = (exs) => ({ duration_min: 10, exercises: refs(exs.slice(0, 2), 2, "10") });

const FULL_A = pick(["quadriceps", "chest", "middle back", "abdominals"], null);
const FULL_B = pick(["hamstrings", "shoulders", "biceps", "abdominals"], null);
const FULL_C = pick(["glutes", "chest", "middle back", "triceps"], null);
const HOTEL = pick(["quadriceps", "abdominals", "glutes"], "none");

// ---- 4. Time helpers — weeks are Mon-anchored; "today" is live demo day
const DAY = 86400000;
const today = new Date();
const monday = new Date(today); monday.setHours(9, 0, 0, 0);
monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7)); // this week's Monday
const iso = (d) => d.toISOString();
const dateStr = (d) => d.toISOString().slice(0, 10);
const wk = (weeksAgo, dayOffset = 0, hour = 18) => {
  const d = new Date(monday.getTime() - weeksAgo * 7 * DAY + dayOffset * DAY);
  d.setHours(hour, 15, 0, 0);
  return d;
};

// ---- 5. Profile
await rest("POST", "profiles", {
  user_id: userId, name: "Maya", tz: "Asia/Kolkata",
  goal: "get consistent again after two failed attempts",
  fitness_level: "intermediate beginner — knows the movements, loses the habit",
  body_type: "average build",
  availability: { days_per_week: 3, minutes_per_session: 45, raw: "3 days, 45 min" },
  equipment: "dumbbell none", quit_reasons: "work travel and guilt spirals after missing sessions",
  motivation_weights: { streak: 0.15, progress: 0.55, encouragement: 0.15, accountability: 0.15 },
  quiet_hours: { start: "21:30", end: "07:30" },
  telegram_chat_id: PRESENTER_TG, par_q_status: "passed", onboarding_step: 100,
  created_at: iso(wk(5, 0, 10)),
});

// ---- 6. Six weekly plans + sessions
const weeks = [
  { ago: 5, rationale: "Week 1 is calibration, not optimization: three short full-body sessions at low intensity so we learn what actually fits your days. We adjust from what happens, not from what we hope.", sessions: [
    { day: 0, t: "Full Body A — easy start", dur: 30, int: "low", ex: FULL_A, st: "done", rpe: "just_right" },
    { day: 2, t: "Full Body B — easy start", dur: 30, int: "low", ex: FULL_B, st: "done", rpe: "too_hard" },
    { day: 4, t: "Full Body C — easy start", dur: 30, int: "low", ex: FULL_C, st: "skipped", rpe: null },
  ]},
  { ago: 4, rationale: "You showed up 2 of 3 last week and Thursday felt too hard — so this week holds the same volume but softens the middle session. Consistency first; intensity is earned.", sessions: [
    { day: 0, t: "Full Body A", dur: 35, int: "low", ex: FULL_A, st: "done", rpe: "just_right" },
    { day: 2, t: "Full Body B — softened", dur: 30, int: "low", ex: FULL_B, st: "done", rpe: "just_right" },
    { day: 4, t: "Full Body C", dur: 35, int: "moderate", ex: FULL_C, st: "done", rpe: "just_right" },
  ]},
  { ago: 3, rationale: "Travel week — you told me about the Pune trip, so the plan bends instead of breaking: three 15-minute hotel-room sessions, no equipment. Keeping the streak alive matters more than perfect workouts.", sessions: [
    { day: 0, t: "Hotel-room session (travel mode)", dur: 15, int: "low", ex: HOTEL, st: "done", rpe: "just_right" },
    { day: 2, t: "Hotel-room session (travel mode)", dur: 15, int: "low", ex: HOTEL, st: "done", rpe: "too_easy" },
    { day: 4, t: "Hotel-room session (travel mode)", dur: 15, int: "low", ex: HOTEL, st: "skipped", rpe: null },
  ]},
  { ago: 2, rationale: "Back from travel with the streak intact — that week is exactly why this works. Rebuilding to full sessions at your normal volume; last week's short sessions kept the habit warm, so no restart penalty.", sessions: [
    { day: 0, t: "Full Body A — back home", dur: 40, int: "moderate", ex: FULL_A, st: "done", rpe: "just_right" },
    { day: 2, t: "Full Body B", dur: 40, int: "moderate", ex: FULL_B, st: "done", rpe: "just_right" },
    { day: 4, t: "Full Body C", dur: 40, int: "moderate", ex: FULL_C, st: "done", rpe: "just_right" },
  ]},
  { ago: 1, rationale: "Perfect week 4 and two 'too easy' reports since — you've earned a small step up: +5 minutes per session and a touch more volume. Numbers going up, exactly how you like it.", sessions: [
    { day: 0, t: "Full Body A — level up", dur: 45, int: "moderate", ex: FULL_A, st: "done", rpe: "just_right" },
    { day: 2, t: "Full Body B — level up", dur: 45, int: "moderate", ex: FULL_B, st: "partial", rpe: "too_hard" },
    { day: 4, t: "Full Body C — level up", dur: 45, int: "moderate", ex: FULL_C, st: "done", rpe: "just_right" },
  ]},
  { ago: 0, rationale: "Wednesday ran hot last week (too hard + only partial), so this week keeps Monday's win-size and trims midweek by 5 minutes. Consolidate, then climb.", sessions: [
    { day: 0, t: "Full Body A", dur: 45, int: "moderate", ex: FULL_A, st: "done", rpe: "just_right" },
    { day: 1, t: "Full Body B — trimmed", dur: 40, int: "moderate", ex: FULL_B, st: "planned", rpe: null },
    { day: 4, t: "Full Body C", dur: 45, int: "moderate", ex: FULL_C, st: "planned", rpe: null },
  ]},
];

const uuid = () => crypto.randomUUID();
let planCount = 0, sessionCount = 0;
const planIds = [];
for (const w of weeks) {
  const planId = uuid();
  planIds.push(planId);
  await rest("POST", "plans", {
    id: planId, user_id: userId, week_start: dateStr(wk(w.ago, 0)),
    status: w.ago === 0 ? "active" : "superseded", rationale: w.rationale, created_at: iso(wk(w.ago, -1, 18)),
  });
  const rows = w.sessions.map((s) => ({
    id: uuid(), plan_id: planId, user_id: userId,
    scheduled_date: dateStr(wk(w.ago, s.day)), title: s.t, duration_min: s.dur, intensity: s.int,
    exercise_ids: refs(s.ex), fallback: fb(s.ex), status: s.st, rpe: s.rpe,
    note: w.ago === 3 ? "travel adaptation" : null,
    completed_at: ["done", "partial"].includes(s.st) ? iso(wk(w.ago, s.day, 19)) : null,
  }));
  await rest("POST", "sessions", rows);
  planCount++; sessionCount += rows.length;
}

// ---- 7. Interruptions (the travel week + one fatigue day)
await rest("POST", "interruptions", [
  { user_id: userId, type: "travel", details: { days: 5, text: "Pune work trip Mon-Fri" }, reported_at: iso(wk(3, -1, 20)), resolution: "hotel-room sessions substituted" },
  { user_id: userId, type: "fatigue", details: { text: "barely slept, big deadline" }, reported_at: iso(wk(1, 2, 8)), resolution: "session trimmed to 45->30 min" },
]);

// ---- 8. Chat history (key moments; every row carries cards for PostgREST)
const M = (weeksAgo, day, hour, role, content) => ({ user_id: userId, role, content, cards: [], created_at: iso(wk(weeksAgo, day, hour)) });
await rest("POST", "messages", [
  M(3, -1, 20, "user", "heads up - I'm in Pune for work all of next week, hotel has no gym 😩"),
  M(3, -1, 20, "coach", "Travel mode on ✈️ I swapped your three sessions for 15-minute hotel-room versions — no equipment, just floor space. Why: travel weeks are where most people's plans die; keeping the streak achievable matters more than perfect workouts. Not yours. Your streak stays alive."),
  M(3, 4, 21, "user", "only managed 2 of the 3 hotel workouts"),
  M(3, 4, 21, "coach", "2 of 3 in a travel week is a WIN, not a miss — that's the week most plans die and yours didn't. No adjustment needed; next week we rebuild to full sessions like nothing happened. Because nothing did."),
  M(2, 0, 8, "coach", "MILESTONE — Week 4 review 🎯\n\nWhat's working: you've trained every single week, including a travel week (that's the hard part, and it's behind you). 10 of 12 sessions completed — 83% adherence.\n\nWhat changed: your RPE reports went from 'too hard' in week 1 to steady 'just right' — your base is genuinely building.\n\nWhat's next: you've earned progression. Small volume bumps when the numbers say you're ready — and they're starting to say it."),
  M(1, 2, 21, "user", "only got through half of today, that deadline is killing me"),
  M(1, 2, 21, "coach", "Logged as partial — and partial counts. Showing up at 50% on a deadline week beats 100% of the workout you didn't do. I've noted Wednesday ran hot; next week's plan will trim midweek. Rest tonight."),
  M(0, 0, 19, "user", "done with monday's session, felt good"),
  M(0, 0, 19, "coach", "Logged: Full Body A done ✅ That's 6 weeks of showing up — week 3 was a travel week and weeks didn't break. This is what building the habit actually looks like. Wednesday's trimmed session is next."),
]);

// ---- 9. Nudge history — the motivation-learning signal (progress style works for Maya)
const N = (weeksAgo, day, style, type, outcome, text) => ({
  user_id: userId, type, channel: "telegram", style, content: text,
  sent_at: iso(wk(weeksAgo, day, 8)), outcome, outcome_at: iso(wk(weeksAgo, day, 14)),
});
await rest("POST", "nudges", [
  N(5, 0, "encouragement", "workout_reminder", true, "Fresh start day! Your first session is short on purpose 💪"),
  N(5, 2, "streak", "workout_reminder", true, "Day 2 of the chain — don't break it now"),
  N(5, 4, "accountability", "workout_reminder", false, "Coach checking in: Friday's session is on the board"),
  N(4, 0, "progress", "workout_reminder", true, "Week 2: your volume is already +10% vs day one 📈"),
  N(4, 2, "encouragement", "workout_reminder", true, "Midweek session — softened just for this week"),
  N(4, 4, "progress", "workout_reminder", true, "3 for 3 this week would be a personal record. It's right there 📈"),
  N(3, 0, "progress", "workout_reminder", true, "15 minutes in a hotel room still counts on the graph 📈"),
  N(3, 2, "streak", "workout_reminder", true, "Travel week, streak intact — keep the chain alive"),
  N(3, 4, "accountability", "workout_reminder", false, "Last hotel session waiting — shall we?"),
  N(2, 0, "progress", "workout_reminder", true, "Back home: full sessions return, and your baseline is higher than week 1 📈"),
  N(2, 2, "encouragement", "workout_reminder", true, "You're in the groove — enjoy today's session"),
  N(2, 4, "progress", "workout_reminder", true, "Perfect week loading… one session left 📈"),
  N(1, 0, "progress", "workout_reminder", true, "Level-up week: +5 min per session because the numbers earned it 📈"),
  N(1, 2, "streak", "workout_reminder", false, "5-week chain on the line today"),
  N(1, 4, "progress", "workout_reminder", true, "Finish the week strong: 2 of 3 logged, graph's waiting 📈"),
  N(0, 0, "progress", "workout_reminder", true, "Week 6. Remember week 1 you? She'd be staring at this graph 📈"),
]);

// ---- 10. Today's context bits (water + a meal)
await rest("POST", "water_logs", [
  { user_id: userId, amount_ml: 250, logged_at: iso(new Date(Date.now() - 3 * 3600000)) },
  { user_id: userId, amount_ml: 500, logged_at: iso(new Date(Date.now() - 1 * 3600000)) },
]);
await rest("POST", "food_logs", [{
  user_id: userId, description: "poha with peanuts and a chai", calories: 340, protein_g: 9, carbs_g: 52, fat_g: 11,
  logged_at: iso(new Date(Date.now() - 4 * 3600000)),
}]);

// ---- Summary
const done = sessionCount;
console.log(`Seeded: ${planCount} plans, ${sessionCount} sessions, 2 interruptions, 10 messages, 16 nudges.`);
console.log(`Login: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
console.log(`Telegram nudges -> ${PRESENTER_TG ? "presenter phone (" + PRESENTER_TG + ")" : "in-app only (set PRESENTER_TELEGRAM_CHAT_ID in .env)"}`);
