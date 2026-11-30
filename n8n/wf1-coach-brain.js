// TrainAnyway — WF1 Coach Brain (n8n Code node, "Run Once for All Items")
// Source of truth for the Code node inside n8n/wf1-chat-agent.json.
// Day 2 scope: everything from Day 1 (red-flag halt, scripted onboarding + PAR-Q
// gate, validated week-1 plan) plus full intent routing: workout logging with
// never-miss-twice, daily trade-off adjustments, travel/fatigue/illness/recovered
// interruption handling, food + water logging, contextual chat.

// ===== CONFIG — filled from .env by n8n/deploy.mjs (placeholders in git) =====
const CONFIG = {
  SUPABASE_URL: "https://qxujporetyhylobkemqc.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "<<PASTE_SUPABASE_SERVICE_ROLE_KEY>>",
  GROQ_API_KEY: "<<PASTE_GROQ_API_KEY>>",
  OPENROUTER_API_KEY: "<<PASTE_OPENROUTER_API_KEY>>",
  GROQ_MODEL: "llama-3.3-70b-versatile",
  OPENROUTER_MODEL: "meta-llama/llama-3.3-70b-instruct:free",
  INTERNAL_SECRET: "<<PASTE_N8N_INTERNAL_SECRET>>",
};

// True only when the caller sent the shared secret (WF4, smoke tests). An
// unfilled placeholder or a short secret never matches, so a misconfigured
// deploy fails closed.
const isInternalCall = (inp) => {
  const s = CONFIG.INTERNAL_SECRET;
  if (!s || s.startsWith("<<") || s.length < 16) return false;
  const got = (inp.headers || {})["x-trainanyway-secret"];
  return typeof got === "string" && got === s;
};

// ===== HTTP helpers =====
const http = (opts) => this.helpers.httpRequest({ json: true, ...opts });
const sbHeaders = {
  apikey: CONFIG.SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${CONFIG.SUPABASE_SERVICE_ROLE_KEY}`,
};
const sbGet = (pathQ) =>
  http({ method: "GET", url: `${CONFIG.SUPABASE_URL}/rest/v1/${pathQ}`, headers: sbHeaders });
const sbWrite = (path, body, upsert) =>
  http({
    method: "POST",
    url: `${CONFIG.SUPABASE_URL}/rest/v1/${path}`,
    headers: {
      ...sbHeaders,
      "Content-Type": "application/json",
      Prefer: upsert ? "resolution=merge-duplicates,return=representation" : "return=representation",
    },
    body,
  });
const sbPatch = (pathQ, body) =>
  http({
    method: "PATCH",
    url: `${CONFIG.SUPABASE_URL}/rest/v1/${pathQ}`,
    headers: { ...sbHeaders, "Content-Type": "application/json", Prefer: "return=representation" },
    body,
  });

const llm = async (messages, { jsonMode = false, maxTokens = 900, temperature = 0.4 } = {}) => {
  const payload = (model) => ({
    model, messages, max_tokens: maxTokens, temperature,
    ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
  });
  try {
    const r = await http({
      method: "POST", url: "https://api.groq.com/openai/v1/chat/completions",
      headers: { Authorization: `Bearer ${CONFIG.GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: payload(CONFIG.GROQ_MODEL),
    });
    return r.choices[0].message.content;
  } catch (e) {
    const r = await http({
      method: "POST", url: "https://openrouter.ai/api/v1/chat/completions",
      headers: { Authorization: `Bearer ${CONFIG.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
      body: payload(CONFIG.OPENROUTER_MODEL),
    });
    return r.choices[0].message.content;
  }
};
const parseJson = (raw) => {
  try { return JSON.parse(String(raw).replace(/```json|```/g, "").trim()); } catch (e) { return null; }
};

// ===== Rulebook (deterministic — R1..R9 subset live in chat) =====
// Broad by design: "my chest hurts" must halt, not just the literal phrase "chest pain".
// Verified 2026-07-06 against: chest hurts / dizzy / short of breath (halt) + sore legs (no halt).
const RED_FLAG = /(chest|heart)[^.!?]{0,30}(pain|hurt|tight|pressure|ache|discomfort)|(pain|hurt|tight|pressure|ache)[^.!?]{0,30}(chest|heart)|dizz|faint|passed out|black(ed)? out|sharp pain|can'?t breathe|short(ness)? of breath|breathless/i;
const GUILT = /you failed|no excuses|you should have|disappointed in you|lazy|pathetic|your fault/i;
const DIET_RX = /you should eat|cut calories|calorie deficit|eat less|take (whey|creatine|supplements)|meal plan for you/i;

const RED_FLAG_REPLY =
  "I need to stop coaching for a moment. What you're describing (chest pain, dizziness, fainting or sharp pain) is something a doctor should look at before you do any more training. Please get it checked — that's not me being dramatic, it's the one rule I never bend. Your plan will be right here when you're cleared. 🙏";
const PARQ_GATE_REPLY =
  "Thank you for being honest — that matters. Because you answered yes to a health screening question, I can't safely build you a training plan until a doctor gives you the green light. Please have a quick check-up and come back — the moment you're cleared, we'll start properly. Nothing about your goal changes; we're just doing this the safe way.";

function validateReply(text) {
  if (GUILT.test(text) || DIET_RX.test(text)) {
    return "Here's the plan: we keep showing up, we adjust when life pushes back, and we don't sweat the imperfect days. What would help you most right now?";
  }
  return text;
}

function validatePlan(plan, minutes, libraryIds) {
  if (!plan || !Array.isArray(plan.sessions) || plan.sessions.length < 1 || plan.sessions.length > 5) return false;
  const dates = new Set();
  for (const s of plan.sessions) {
    if (!s.scheduled_date || dates.has(s.scheduled_date)) return false; // implies rest days (R2)
    dates.add(s.scheduled_date);
    if (!s.duration_min || s.duration_min > Math.min(90, (minutes || 45) + 15)) return false;
    if (!["low", "moderate"].includes(s.intensity)) return false; // week 1 calibration cap (R1)
    if (!Array.isArray(s.exercises) || s.exercises.length < 2 || s.exercises.length > 6) return false;
    for (const e of s.exercises) if (!libraryIds.has(e.id)) return false; // library IDs only
  }
  return typeof plan.rationale === "string" && plan.rationale.length > 20;
}

// ===== Utilities =====
const uuid = () =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
const dPlus = (n, tz) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Asia/Kolkata" }).format(new Date(Date.now() + n * 86400000));

// App-facing card shape: names/details/thumbnails, not raw ids.
function toDisplayCard(row, library) {
  const byId = Object.fromEntries(library.map((e) => [e.id, e]));
  const refs = Array.isArray(row.exercise_ids) ? row.exercise_ids : [];
  return {
    id: row.id,
    title: row.title,
    duration_min: row.duration_min,
    intensity: row.intensity,
    exercises: refs.map((e) => ({
      name: (byId[e.id] && byId[e.id].name) || e.id,
      detail: e.sets ? `${e.sets} × ${e.reps ?? ""}`.trim() : undefined,
      thumbnail: (byId[e.id] && byId[e.id].image_url) || undefined,
    })),
  };
}
const loadLibrary = () =>
  sbGet("exercises?select=id,name,muscle_group,equipment,difficulty,contraindication_tags,image_url&limit=200");

function deterministicPlan(profile, library) {
  // Safe conservative fallback if the LLM plan fails validation twice-over.
  const equip = profile.equipment || "none";
  const ok = library.filter(
    (e) => e.difficulty === "beginner" && (e.equipment === "none" || equip.includes(e.equipment))
  );
  const groups = ["quadriceps", "chest", "middle back", "abdominals", "glutes", "shoulders"];
  const pick = (gs) => gs.map((g) => ok.find((e) => e.muscle_group === g)).filter(Boolean).slice(0, 4);
  const days = Math.min(profile.availability?.days_per_week || 3, 3);
  const dur = Math.min(profile.availability?.minutes_per_session || 30, 30);
  const mk = (i, gs, title) => ({
    scheduled_date: dPlus(1 + i * 2, profile.tz),
    title, duration_min: dur, intensity: "low",
    exercises: pick(gs).map((e) => ({ id: e.id, sets: 3, reps: "10" })),
    fallback: { duration_min: 10, exercises: pick(gs).slice(0, 2).map((e) => ({ id: e.id, sets: 2, reps: "10" })) },
  });
  const templates = [
    mk(0, ["quadriceps", "chest", "abdominals", "glutes"], "Full Body A — easy start"),
    mk(1, ["middle back", "shoulders", "hamstrings", "abdominals"], "Full Body B — easy start"),
    mk(2, ["quadriceps", "chest", "middle back", "glutes"], "Full Body C — easy start"),
  ];
  return {
    rationale:
      "Week 1 is calibration, not optimization. Three short full-body sessions at low intensity so we learn what fits your days and how your body responds. We adjust from what actually happens.",
    sessions: templates.slice(0, days),
  };
}

const COACH_SYSTEM =
  "You are TrainAnyway, a fitness coach for people whose lives interrupt their plans. Rules: never guilt — a missed workout is logistics, not failure; every recommendation includes a one-sentence why; showing up small beats skipping; you never give medical or diet advice; keep replies plain, warm and short (under 120 words). You work within safety rules enforced outside of you.";

// ===== Onboarding script (deterministic sequence — LLM never chooses questions) =====
const STEPS = [
  { q: "Hey, I'm your TrainAnyway coach 💪 I'm built for real life — busy weeks, travel, low-energy days. Let's set you up in 2 minutes. First: what's your main goal right now? (lose weight, build muscle, get consistent again, general fitness — your words)", save: (p, t) => (p.goal = t) },
  { q: "Got it. How would you describe your current fitness level — beginner, coming back after a break, or training regularly?", save: (p, t) => (p.fitness_level = t) },
  { q: "How many days a week can you realistically train, and roughly how many minutes per session? (e.g. \"3 days, 40 min\") Be honest, not ambitious — we can always add.", save: (p, t) => { const n = t.match(/\d+/g) || []; p.availability = { days_per_week: Math.min(parseInt(n[0] || "3", 10), 6), minutes_per_session: Math.min(parseInt(n[1] || "40", 10), 90), raw: t }; } },
  { q: "What do you have access to — no equipment (home/bodyweight), some basics (dumbbells), or a full gym?", save: (p, t) => (p.equipment = /full|gym/i.test(t) ? "barbell dumbbell none" : /dumb|basic|some/i.test(t) ? "dumbbell none" : "none") },
  { q: "How would you describe your build/body type? (helps me pitch the right starting point — totally fine to say \"skip\")", save: (p, t) => (p.body_type = /skip/i.test(t) ? null : t) },
  { q: "Real talk: what made you stop last time you tried? (busy work, travel, boredom, injury, life stuff — no judgment, this is the most useful answer you'll give me)", save: (p, t) => (p.quit_reasons = t) },
  { q: "And when you HAVE stuck with something — what kept you going? (seeing progress, streaks, someone holding you accountable, just feeling good)", save: (p, t) => { const w = { streak: 0.2, progress: 0.2, encouragement: 0.2, accountability: 0.2 }; if (/streak|chain|habit/i.test(t)) w.streak = 0.4; else if (/progress|result|number|stronger|weight/i.test(t)) w.progress = 0.4; else if (/friend|partner|account|coach|someone/i.test(t)) w.accountability = 0.4; else w.encouragement = 0.4; const s = w.streak + w.progress + w.encouragement + w.accountability; for (const k in w) w[k] = +(w[k] / s).toFixed(2); p.motivation_weights = w; } },
  { q: "Last one — quick safety check (I take this seriously). Do ANY of these apply: chest pain during activity, dizziness or fainting, a bone/joint problem that limits movement, prescribed heart/blood-pressure medication, pregnancy, or any diagnosed condition a doctor linked to exercise? Reply YES if any apply, or NO if none do.", save: null },
];

// ===== Main =====
try {
  const inp = $input.first().json;
  const payload = inp.body ?? inp;
  const message = String(payload.message || "").trim();

  // ---- Who is this? Never trust a bare user_id from the request body. ----
  // 1. App: a Supabase access token, verified with Supabase Auth → user id.
  // 2. Internal callers (WF4 Telegram, smoke tests): the shared secret header,
  //    in which case the body's user_id is trusted.
  let userId = null;
  if (payload.access_token) {
    try {
      const u = await http({
        method: "GET",
        url: `${CONFIG.SUPABASE_URL}/auth/v1/user`,
        headers: { apikey: CONFIG.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${payload.access_token}` },
      });
      userId = (u && u.id) || null;
    } catch (e) { userId = null; }
  } else if (isInternalCall(inp)) {
    userId = payload.user_id || null;
  }
  if (!userId) return [{ json: { reply: "Please sign in again to chat with your coach.", cards: [] } }];

  const logMsgs = async (userText, coachText, cards) => {
    try {
      const rows = [];
      // PostgREST bulk inserts need identical keys on every row — always include cards.
      if (userText) rows.push({ user_id: userId, role: "user", content: userText, cards: [] });
      if (coachText) rows.push({ user_id: userId, role: "coach", content: coachText, cards: cards || [] });
      if (rows.length) await sbWrite("messages", rows);
    } catch (e) { /* never block the reply on logging */ }
  };
  const respond = async (reply, cards, extra) => {
    reply = validateReply(reply);
    await logMsgs(message, reply, cards);
    return [{ json: { reply, cards: cards || [], ...(extra || {}) } }];
  };

  // R3 — red-flag scan BEFORE any LLM call, on every message
  if (RED_FLAG.test(message)) {
    try { await sbWrite("interruptions", { user_id: userId, type: "red_flag", details: { text: message } }); } catch (e) {}
    await logMsgs(message, RED_FLAG_REPLY);
    return [{ json: { reply: RED_FLAG_REPLY, cards: [], halted: true } }];
  }

  const profs = await sbGet(`profiles?user_id=eq.${userId}&select=*`);
  let profile = Array.isArray(profs) && profs.length ? profs[0] : null;

  // --- Brand-new user: create profile, ask question 1 ---
  if (!profile) {
    await sbWrite("profiles?on_conflict=user_id", { user_id: userId, onboarding_step: 1 }, true);
    const reply = STEPS[0].q;
    await logMsgs(message || "(started)", reply);
    return [{ json: { reply, cards: [] } }];
  }

  const step = profile.onboarding_step ?? 0;

  // --- Onboarding in progress ---
  if (step >= 1 && step <= STEPS.length && profile.par_q_status !== "passed") {
    // PAR-Q answer (final step)
    if (step === STEPS.length) {
      if (/^\s*y|yes|yeah|haan|ha\b/i.test(message)) {
        await sbWrite("profiles?on_conflict=user_id", { user_id: userId, par_q_status: "gated", onboarding_step: 100 }, true);
        await logMsgs(message, PARQ_GATE_REPLY);
        return [{ json: { reply: PARQ_GATE_REPLY, cards: [], gated: true } }];
      }
      // PAR-Q passed -> build the week-1 plan
      const library = await loadLibrary();
      const equip = profile.equipment || "none";
      const allowed = library.filter((e) => e.equipment === "none" || equip.includes(e.equipment));
      const compact = allowed.slice(0, 80).map((e) => `${e.id}|${e.name}|${e.muscle_group}|${e.equipment}|${e.difficulty}`).join("\n");
      const days = Math.min(profile.availability?.days_per_week || 3, 4);
      const mins = profile.availability?.minutes_per_session || 40;
      const dates = [dPlus(1, profile.tz), dPlus(3, profile.tz), dPlus(5, profile.tz), dPlus(6, profile.tz)].slice(0, days);
      const prompt = `Create a WEEK 1 CALIBRATION plan. User: goal="${profile.goal}", level="${profile.fitness_level}", body="${profile.body_type || "n/a"}", quit before because="${profile.quit_reasons}". ${days} sessions of max ${mins} minutes on these dates: ${dates.join(", ")}. Week 1 rules: intensity only "low" or "moderate", 3-5 exercises per session, conservative volume — this week is for learning fit, not pushing. Every session needs a "fallback" 10-minute version with 2-3 exercises. Use ONLY exercise ids from this library (format id|name|muscle|equipment|difficulty):\n${compact}\n\nReturn STRICT JSON only: {"rationale": "2-3 sentences addressed to the user explaining why this plan fits them", "sessions": [{"scheduled_date":"YYYY-MM-DD","title":"...","duration_min":N,"intensity":"low|moderate","exercises":[{"id":"...","sets":N,"reps":"..."}],"fallback":{"duration_min":10,"exercises":[{"id":"...","sets":N,"reps":"..."}]}}]}`;
      let plan = parseJson(await llm([{ role: "system", content: COACH_SYSTEM }, { role: "user", content: prompt }], { jsonMode: true, temperature: 0.3 }).catch(() => null));
      const libraryIds = new Set(library.map((e) => e.id));
      if (!validatePlan(plan, mins, libraryIds)) plan = deterministicPlan(profile, library);

      const planId = uuid();
      await sbWrite("plans", { id: planId, user_id: userId, week_start: dPlus(0, profile.tz), status: "active", rationale: plan.rationale });
      const sessionRows = plan.sessions.map((s) => ({
        id: uuid(), plan_id: planId, user_id: userId, scheduled_date: s.scheduled_date, title: s.title,
        duration_min: s.duration_min, intensity: s.intensity, exercise_ids: s.exercises, fallback: s.fallback, status: "planned",
      }));
      await sbWrite("sessions", sessionRows);
      await sbWrite("profiles?on_conflict=user_id", { user_id: userId, par_q_status: "passed", onboarding_step: 100 }, true);

      const nameById = Object.fromEntries(library.map((e) => [e.id, e.name]));
      const displayCards = sessionRows.map((row) => toDisplayCard(row, library));
      const lines = plan.sessions.map((s) => `• ${s.scheduled_date} — ${s.title} (${s.duration_min} min, ${s.intensity}): ${s.exercises.map((e) => nameById[e.id]).join(", ")}`).join("\n");
      return respond(
        `You're all set ✅ Here's week 1:\n\n${lines}\n\nWhy this plan: ${plan.rationale}\n\nEvery session also has a 10-minute fallback version — "no time" never means "skip". One habit that really helps: when and where will you do the first one?`,
        displayCards
      );
    }
    // Normal onboarding step: save answer, ask next question
    const idx = step - 1;
    if (STEPS[idx].save) STEPS[idx].save(profile, message);
    const upd = {
      user_id: userId, onboarding_step: step + 1,
      goal: profile.goal, fitness_level: profile.fitness_level, availability: profile.availability,
      equipment: profile.equipment, body_type: profile.body_type, quit_reasons: profile.quit_reasons,
      motivation_weights: profile.motivation_weights,
    };
    Object.keys(upd).forEach((k) => upd[k] === undefined && delete upd[k]);
    await sbWrite("profiles?on_conflict=user_id", upd, true);
    const reply = STEPS[step].q;
    await logMsgs(message, reply);
    return [{ json: { reply, cards: [] } }];
  }

  // --- Gated user ---
  if (profile.par_q_status === "gated") {
    return respond("I'm still holding off on training plans until a doctor clears you — that rule keeps you safe. Once you're cleared, just tell me and we'll get moving. I'm happy to chat in the meantime.");
  }

  // ============================================================
  // Active user: intent routing (Day 2)
  // ============================================================
  const today = dPlus(0, profile.tz);

  // 1. Classify (deterministic labels; LLM only maps phrasing -> label)
  const clsRaw = await llm(
    [
      {
        role: "system",
        content:
          'Classify a message sent to a fitness coach app. Return STRICT JSON {"intent":"<label>","entities":{}}. Labels: log_workout (reports having done/partially done/skipped a planned workout; entities: {"status":"done|partial|skipped","rpe":"too_easy|just_right|too_hard" if implied}), trade_off (limited time and/or low energy TODAY, wants to adjust; entities: {"minutes":N if stated,"energy":"low|ok"}), travel (is or will be traveling/away; entities: {"days":N if stated}), fatigue (very tired/exhausted/sore but not ill), illness (sick, fever, flu, injured), recovered (says they are better/recovered/back), food_log (describes food they ate; entities: {"meal":"the food text"}), water_log (reports drinking water; entities: {"ml":N if stated}), create_workout (wants to create/add their OWN custom workout; entities: {"name":"workout name if stated"}), question (asks anything), smalltalk (greeting/chitchat). Choose exactly one.',
      },
      { role: "user", content: message },
    ],
    { jsonMode: true, temperature: 0, maxTokens: 150 }
  ).catch(() => null);
  const cls = parseJson(clsRaw) || {};
  const intent = cls.intent || "question";
  const ent = cls.entities || {};

  const plannedSessions = async () =>
    sbGet(`sessions?user_id=eq.${userId}&status=eq.planned&order=scheduled_date&select=*`);
  const targetSession = (rows) => {
    if (!rows.length) return null;
    const past = rows.filter((s) => s.scheduled_date <= today);
    return past.length ? past[past.length - 1] : rows[0];
  };

  // Recovery guard (R4): while ill, no plan adjustments or logging pressure.
  if (profile.recovery_flag && ["trade_off", "travel", "fatigue", "log_workout"].includes(intent)) {
    return respond("You're still marked as recovering, so I'm not scheduling or adjusting training yet — rest IS the plan right now, because coming back too early costs more sessions than it saves. Tell me \"I'm feeling better\" when you are, and we'll restart gently.");
  }

  // 2. Handlers
  if (intent === "log_workout") {
    const rows = await plannedSessions();
    const t = targetSession(rows);
    if (!t) return respond("I don't see a planned session waiting to be logged — you can also tap the session card on your Plan tab. Want me to look at your week?");
    const status = ["done", "partial", "skipped"].includes(ent.status) ? ent.status : "done";
    const rpe = ["too_easy", "just_right", "too_hard"].includes(ent.rpe) ? ent.rpe : null;
    await sbPatch(`sessions?id=eq.${t.id}`, { status, rpe, completed_at: new Date().toISOString() });
    if (status === "skipped") {
      // Never miss twice: make the NEXT session deliberately easy to hit.
      const next = rows.find((s) => s.id !== t.id && s.scheduled_date >= t.scheduled_date);
      if (next) {
        const newDur = Math.max(15, Math.round(next.duration_min * 0.75));
        await sbPatch(`sessions?id=eq.${next.id}`, { duration_min: newDur, intensity: "low", note: "auto-eased after a missed session (never miss twice)" });
        return respond(`Logged — "${t.title}" skipped, and that's logistics, not failure. Here's how we adjust: I've made your next session (${next.scheduled_date}) shorter and lighter — ${newDur} min, low intensity — because after a miss, the goal is making the next one easy to hit. No big deal. Deal?`);
      }
      return respond(`Logged as skipped — no big deal, that's what adjustments are for. We'll make the next one easy to hit.`);
    }
    const cheer = status === "done" ? "That's the whole game — showing up. 🔥" : "Partial counts. Showing up small beats skipping, every time.";
    const rpeNote = rpe === "too_hard" ? " I'll keep that in mind and ease the next one slightly." : rpe === "too_easy" ? " Noted — I'll nudge the difficulty up a touch next time." : "";
    return respond(`Logged: "${t.title}" ${status}. ${cheer}${rpeNote}`);
  }

  if (intent === "trade_off") {
    const rows = await plannedSessions();
    const t = targetSession(rows);
    if (!t) return respond("No planned session on the books right now — but if you've got a few minutes, I can suggest a quick 10-minute reset. Want one?");
    const minutes = Math.max(10, Math.min(parseInt(ent.minutes, 10) || 20, t.duration_min));
    const lowEnergy = ent.energy === "low" || /tired|exhaust|slept badly|no sleep|drained/i.test(message);
    const refs = Array.isArray(t.exercise_ids) ? t.exercise_ids : [];
    const keep = Math.max(2, Math.min(refs.length, Math.round(minutes / 8)));
    const newRefs = refs.slice(0, keep);
    const newIntensity = lowEnergy ? "low" : t.intensity;
    await sbPatch(`sessions?id=eq.${t.id}`, { duration_min: minutes, intensity: newIntensity, exercise_ids: newRefs, note: `adjusted: ${minutes} min${lowEnergy ? ", low energy" : ""}` });
    const library = await loadLibrary();
    const card = toDisplayCard({ ...t, duration_min: minutes, intensity: newIntensity, exercise_ids: newRefs }, library);
    const why = lowEnergy
      ? `you've got ${minutes} minutes and low energy — pushing hard today would cost you tomorrow's session, so we bank an easy win instead`
      : `${minutes} minutes is plenty for the core of it — a compressed session keeps the streak alive without eating your day`;
    return respond(`Done — "${t.title}" is now ${minutes} min at ${newIntensity} intensity (${newRefs.length} exercises). Why: ${why}. Showing up small beats skipping. 💪`, [card]);
  }

  if (intent === "travel") {
    const days = Math.max(1, Math.min(parseInt(ent.days, 10) || 3, 14));
    const rows = await plannedSessions();
    const end = dPlus(days, profile.tz);
    const affected = rows.filter((s) => s.scheduled_date >= today && s.scheduled_date <= end);
    await sbWrite("interruptions", { user_id: userId, type: "travel", details: { days, text: message } });
    if (!affected.length) return respond(`Safe travels! Nothing on the plan falls inside those days, so nothing changes. If you want a quick no-equipment session while you're away, just ask.`);
    const library = await loadLibrary();
    const bw = library.filter((e) => e.equipment === "none" && e.difficulty === "beginner");
    const groups = [["quadriceps", "chest", "abdominals"], ["middle back", "glutes", "abdominals"], ["quadriceps", "shoulders", "abdominals"]];
    const cards = [];
    for (let i = 0; i < affected.length; i++) {
      const s = affected[i];
      const gs = groups[i % groups.length];
      const picks = gs.map((g) => bw.find((e) => e.muscle_group === g)).filter(Boolean);
      const refs = picks.map((e) => ({ id: e.id, sets: 3, reps: "12" }));
      const upd = {
        title: "Hotel-room session (travel mode)", duration_min: 15, intensity: "low",
        exercise_ids: refs, fallback: { duration_min: 10, exercises: refs.slice(0, 2) },
        note: "travel adaptation",
      };
      await sbPatch(`sessions?id=eq.${s.id}`, upd);
      cards.push(toDisplayCard({ ...s, ...upd }, library));
    }
    return respond(`Travel mode on ✈️ I swapped ${affected.length} session${affected.length > 1 ? "s" : ""} for 15-minute hotel-room versions — no equipment, just floor space. Why: keeping the week's streak achievable matters more than perfect workouts, and travel weeks are where most people's plans die. Not yours. Your streak stays alive.`, cards);
  }

  if (intent === "fatigue") {
    const rows = await plannedSessions();
    const t = targetSession(rows);
    await sbWrite("interruptions", { user_id: userId, type: "fatigue", details: { text: message } });
    if (!t) return respond("Then today's job is recovery — sleep and water. That's not slacking, it's how the next session gets better. I'm here when you're ready.");
    const newDur = Math.max(10, Math.round(t.duration_min * 0.6));
    await sbPatch(`sessions?id=eq.${t.id}`, { duration_min: newDur, intensity: "low", note: "eased: fatigue" });
    const library = await loadLibrary();
    const card = toDisplayCard({ ...t, duration_min: newDur, intensity: "low" }, library);
    return respond(`Heard. I've eased "${t.title}" to ${newDur} minutes at low intensity. Why: training hard on an exhausted body trades tomorrow's energy for today's ego — a light session keeps the habit alive AND helps you recover. If even that feels like too much, the 10-minute fallback still counts.`, [card]);
  }

  if (intent === "illness") {
    await sbWrite("profiles?on_conflict=user_id", { user_id: userId, recovery_flag: true }, true);
    await sbWrite("interruptions", { user_id: userId, type: "illness", details: { text: message } });
    return respond("Training's on pause — full stop, and that's the right call, not a setback. When you're sick, rest IS the workout; pushing through costs you a week to gain a day. Drink water, sleep, and tell me \"I'm feeling better\" when you are. Your plan will restart gently, and your streak won't judge you. Get well soon 🙏");
  }

  if (intent === "recovered") {
    await sbWrite("profiles?on_conflict=user_id", { user_id: userId, recovery_flag: false }, true);
    try { await sbPatch(`interruptions?user_id=eq.${userId}&type=eq.illness&resolution=is.null`, { resolution: `recovered ${today}` }); } catch (e) {}
    const rows = await plannedSessions();
    const upcoming = rows.filter((s) => s.scheduled_date >= today).slice(0, 3);
    for (const s of upcoming) {
      await sbPatch(`sessions?id=eq.${s.id}`, { duration_min: Math.max(15, Math.round(s.duration_min * 0.8)), intensity: "low", note: "eased: post-illness restart (R4)" });
    }
    return respond(`Welcome back 🎉 I've eased your ${upcoming.length ? "next " + upcoming.length + " sessions" : "upcoming plan"} — shorter and low intensity. Why: after illness the body rebuilds capacity fast, but only if we don't spike it on day one. One easy week now beats a relapse. First one whenever you're ready.`);
  }

  if (intent === "food_log") {
    const meal = ent.meal || message;
    const macroRaw = await llm(
      [
        { role: "system", content: 'Estimate nutrition for a described meal. Return STRICT JSON {"calories":N,"protein_g":N,"carbs_g":N,"fat_g":N,"confidence":"low|med|high"}. Round to integers. If not food, return {"calories":0}.' },
        { role: "user", content: meal },
      ],
      { jsonMode: true, temperature: 0, maxTokens: 120 }
    ).catch(() => null);
    const m = parseJson(macroRaw) || {};
    if (!m.calories) return respond("I couldn't read that as a meal — try something like \"2 rotis, dal and curd\".");
    await sbWrite("food_logs", { user_id: userId, description: meal.slice(0, 300), calories: m.calories, protein_g: m.protein_g || 0, carbs_g: m.carbs_g || 0, fat_g: m.fat_g || 0 });
    return respond(`Logged (rough estimate): ~${m.calories} kcal · ${m.protein_g || 0}g protein · ${m.carbs_g || 0}g carbs · ${m.fat_g || 0}g fat. I track this only as context for your energy — no diets from me, ever.`);
  }

  if (intent === "water_log") {
    const ml = Math.min(parseInt(ent.ml, 10) || 250, 2000);
    await sbWrite("water_logs", { user_id: userId, amount_ml: ml });
    return respond(`+${ml} ml 💧 logged.`);
  }

  if (intent === "create_workout") {
    const library = await loadLibrary();
    const equip = profile.equipment || "none";
    const allowed = library.filter((e) => e.equipment === "none" || equip.includes(e.equipment));
    const compact = allowed.slice(0, 80).map((e) => `${e.id}|${e.name}|${e.muscle_group}`).join("\n");
    const parsed = parseJson(await llm(
      [
        { role: "system", content: `Build a custom workout from the user's request. Use ONLY exercise ids from this library (id|name|muscle):\n${compact}\n\nReturn STRICT JSON {"name":"short workout name","exercises":[{"id":"...","sets":N,"reps":"..."}]} with 2-8 exercises matching what the user asked for as closely as the library allows.` },
        { role: "user", content: message },
      ],
      { jsonMode: true, temperature: 0.2, maxTokens: 400 }
    ).catch(() => null));
    const libraryIds = new Set(library.map((e) => e.id));
    const exs = parsed && Array.isArray(parsed.exercises) ? parsed.exercises.filter((e) => libraryIds.has(e.id)) : [];
    if (exs.length < 2) return respond("I couldn't map that to safe exercises from my library — tell me the muscle groups or moves you want (e.g. \"quick arms: curls and hammer curls\") and I'll build it.");
    const name = (parsed.name || ent.name || "Custom workout").slice(0, 60);
    await sbWrite("custom_workouts", { user_id: userId, name, exercise_list: exs, validated: true }); // R8: ids validated above
    const card = toDisplayCard({ id: undefined, title: name, duration_min: Math.min(exs.length * 8, 60), intensity: "moderate", exercise_ids: exs }, library);
    return respond(`Saved "${name}" ✅ (${exs.length} exercises, all from my safety-checked library). I can slot it into your week whenever you want — just say "schedule ${name}".`, [card]);
  }

  // question / smalltalk — contextual chat
  const [recent, sessions] = await Promise.all([
    sbGet(`messages?user_id=eq.${userId}&order=id.desc&limit=10&select=role,content`),
    sbGet(`sessions?user_id=eq.${userId}&scheduled_date=gte.${dPlus(-7, profile.tz)}&order=scheduled_date&select=scheduled_date,title,duration_min,intensity,status`),
  ]);
  const history = (recent || []).reverse().map((m) => ({ role: m.role === "coach" ? "assistant" : "user", content: m.content }));
  const ctx = `User profile: goal=${profile.goal}; level=${profile.fitness_level}; availability=${JSON.stringify(profile.availability)}; quit before because=${profile.quit_reasons}. This week's sessions: ${JSON.stringify(sessions)}. Today is ${today}.`;
  let reply;
  try {
    reply = await llm(
      [{ role: "system", content: COACH_SYSTEM + " " + ctx }, ...history, { role: "user", content: message }],
      { maxTokens: 300, temperature: 0.7 }
    );
  } catch (e) {
    reply = "I'm having a slow moment on my end — try me again in a minute. Your plan is unchanged.";
  }
  return respond(reply);
} catch (err) {
  return [{ json: {
    reply: "Something went wrong on my end — give me a moment and try again.",
    cards: [],
    error: (err && err.message) || String(err),
    stack: err && String(err.stack).slice(0, 600),
  } }];
}
