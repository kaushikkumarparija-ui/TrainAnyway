// TrainAnyway — WF2 Weekly Plan Engine (n8n Code node)
// Triggers: hourly schedule (fires per-user at Sunday 18:00 local) + manual webhook
// POST /webhook/trainanyway-wf2-run {user_id} for testing/demo ("regenerate my week").
// Regenerates the coming week from what actually happened: adherence, RPE trend,
// interruptions. R1 progression cap enforced deterministically.

const CONFIG = {
  SUPABASE_URL: "https://qxujporetyhylobkemqc.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "<<PASTE_SUPABASE_SERVICE_ROLE_KEY>>",
  GROQ_API_KEY: "<<PASTE_GROQ_API_KEY>>",
  OPENROUTER_API_KEY: "<<PASTE_OPENROUTER_API_KEY>>",
  GROQ_MODEL: "llama-3.3-70b-versatile",
  OPENROUTER_MODEL: "meta-llama/llama-3.3-70b-instruct:free",
  INTERNAL_SECRET: "<<PASTE_N8N_INTERNAL_SECRET>>",
};

// True only when the caller sent the shared secret. An unfilled placeholder or
// a short secret never matches, so a misconfigured deploy fails closed.
const isInternalCall = (inp) => {
  const s = CONFIG.INTERNAL_SECRET;
  if (!s || s.startsWith("<<") || s.length < 16) return false;
  const got = (inp.headers || {})["x-trainanyway-secret"];
  return typeof got === "string" && got === s;
};

const http = (opts) => this.helpers.httpRequest({ json: true, ...opts });
const sbHeaders = { apikey: CONFIG.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${CONFIG.SUPABASE_SERVICE_ROLE_KEY}` };
const sbGet = (q) => http({ method: "GET", url: `${CONFIG.SUPABASE_URL}/rest/v1/${q}`, headers: sbHeaders });
const sbWrite = (path, body) => http({ method: "POST", url: `${CONFIG.SUPABASE_URL}/rest/v1/${path}`, headers: { ...sbHeaders, "Content-Type": "application/json", Prefer: "return=representation" }, body });
const sbPatch = (q, body) => http({ method: "PATCH", url: `${CONFIG.SUPABASE_URL}/rest/v1/${q}`, headers: { ...sbHeaders, "Content-Type": "application/json", Prefer: "return=representation" }, body });

const llm = async (messages, opts = {}) => {
  const payload = (model) => ({ model, messages, max_tokens: opts.maxTokens || 900, temperature: opts.temperature ?? 0.3, ...(opts.jsonMode ? { response_format: { type: "json_object" } } : {}) });
  try {
    const r = await http({ method: "POST", url: "https://api.groq.com/openai/v1/chat/completions", headers: { Authorization: `Bearer ${CONFIG.GROQ_API_KEY}`, "Content-Type": "application/json" }, body: payload(CONFIG.GROQ_MODEL) });
    return r.choices[0].message.content;
  } catch (e) {
    const r = await http({ method: "POST", url: "https://openrouter.ai/api/v1/chat/completions", headers: { Authorization: `Bearer ${CONFIG.OPENROUTER_API_KEY}`, "Content-Type": "application/json" }, body: payload(CONFIG.OPENROUTER_MODEL) });
    return r.choices[0].message.content;
  }
};
const parseJson = (raw) => { try { return JSON.parse(String(raw).replace(/```json|```/g, "").trim()); } catch (e) { return null; } };

const uuid = () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 0x3) | 0x8).toString(16); });
const dPlus = (n, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Asia/Kolkata" }).format(new Date(Date.now() + n * 86400000));
const localParts = (tz) => {
  const now = new Date();
  const hour = parseInt(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hour12: false }).format(now), 10);
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(now);
  return { hour, weekday };
};

const iFactor = (i) => (i === "high" ? 2 : i === "moderate" ? 1.5 : 1);
const loadOf = (sessions) => sessions.reduce((sum, s) => sum + (s.duration_min || 0) * iFactor(s.intensity), 0);

function validatePlan(plan, minutes, libraryIds, maxLoad) {
  if (!plan || !Array.isArray(plan.sessions) || plan.sessions.length < 1 || plan.sessions.length > 5) return "session count";
  const dates = new Set();
  for (const s of plan.sessions) {
    if (!s.scheduled_date || dates.has(s.scheduled_date)) return "duplicate/missing dates (rest days required)";
    dates.add(s.scheduled_date);
    if (!s.duration_min || s.duration_min > Math.min(90, (minutes || 45) + 15)) return "duration out of bounds";
    if (!["low", "moderate"].includes(s.intensity)) return "intensity out of bounds";
    if (!Array.isArray(s.exercises) || s.exercises.length < 2 || s.exercises.length > 6) return "exercise count";
    for (const e of s.exercises) if (!libraryIds.has(e.id)) return `unknown exercise id ${e.id}`;
  }
  if (maxLoad && loadOf(plan.sessions.map((s) => ({ duration_min: s.duration_min, intensity: s.intensity }))) > maxLoad) return "R1: weekly load cap exceeded";
  if (typeof plan.rationale !== "string" || plan.rationale.length < 20) return "rationale missing";
  return null;
}

// ===== Main =====
const results = [];
try {
  const inp = $input.first().json;
  // Schedule ticks carry no HTTP headers; a webhook call ("Manual Run") does,
  // and must present the shared secret — otherwise anyone could fire it.
  if (inp.headers && !isInternalCall(inp)) return [{ json: { ok: false, error: "unauthorized" } }];
  const forceUser = inp.body && inp.body.user_id;

  let users;
  if (forceUser) {
    users = await sbGet(`profiles?user_id=eq.${forceUser}&select=*`);
  } else {
    const all = await sbGet(`profiles?par_q_status=eq.passed&onboarding_step=gte.100&recovery_flag=eq.false&select=*`);
    users = (all || []).filter((p) => {
      const { hour, weekday } = localParts(p.tz);
      return weekday === "Sun" && hour === 18;
    });
  }

  const library = users.length ? await sbGet("exercises?select=id,name,muscle_group,equipment,difficulty,image_url&limit=200") : [];
  const libraryIds = new Set(library.map((e) => e.id));
  const nameById = Object.fromEntries(library.map((e) => [e.id, e.name]));
  const imgById = Object.fromEntries(library.map((e) => [e.id, e.image_url]));

  for (const p of users) {
    try {
      if (p.recovery_flag) { results.push({ user: p.user_id, skipped: "recovering" }); continue; }
      const userId = p.user_id;
      const today = dPlus(0, p.tz);

      // What actually happened last week
      const lastSessions = await sbGet(`sessions?user_id=eq.${userId}&scheduled_date=gte.${dPlus(-8, p.tz)}&scheduled_date=lte.${today}&select=*`);
      const total = lastSessions.length;
      const completed = lastSessions.filter((s) => ["done", "partial"].includes(s.status)).length;
      const adherence = total ? completed / total : 0;
      const rpes = lastSessions.map((s) => s.rpe).filter(Boolean);
      const tooEasy = rpes.filter((r) => r === "too_easy").length;
      const tooHard = rpes.filter((r) => r === "too_hard").length;
      const interruptions = await sbGet(`interruptions?user_id=eq.${userId}&reported_at=gte.${dPlus(-8, p.tz)}&select=type`);
      const lastLoad = loadOf(lastSessions);

      // Progression factor — consistency over perfection (R1 caps the ceiling)
      let factor = 1.0, framing = "steady";
      if (adherence >= 0.8 && tooEasy > tooHard) { factor = 1.1; framing = "progress: last week felt easy and you showed up"; }
      else if (adherence >= 0.8) { factor = 1.05; framing = "small step up: you earned it by showing up"; }
      else if (adherence >= 0.5) { factor = 1.0; framing = "hold steady: consolidate before adding"; }
      else { factor = 0.85; framing = "easier week: the goal is wins you can actually hit"; }
      if (tooHard > tooEasy) { factor = Math.min(factor, 0.9); framing = "dialing back: last week felt too hard"; }
      const maxLoad = Math.max(60, (lastLoad || 120) * Math.min(factor, 1.1));

      const days = Math.min(p.availability?.days_per_week || 3, 5);
      const mins = p.availability?.minutes_per_session || 40;
      const dateOptions = [1, 3, 5, 6, 2, 4, 7].slice(0, days).sort((a, b) => a - b).map((n) => dPlus(n, p.tz));
      const equip = p.equipment || "none";
      const allowed = library.filter((e) => e.equipment === "none" || equip.includes(e.equipment));
      const compact = allowed.slice(0, 80).map((e) => `${e.id}|${e.name}|${e.muscle_group}|${e.equipment}|${e.difficulty}`).join("\n");

      const basePrompt = `Create next week's plan for: goal="${p.goal}", level="${p.fitness_level}". LAST WEEK REALITY: ${completed}/${total} sessions completed (${Math.round(adherence * 100)}% adherence), RPE reports: ${tooEasy} too easy / ${tooHard} too hard, interruptions: ${interruptions.map((i) => i.type).join(", ") || "none"}. Direction: ${framing}. Total weekly load (sum of duration x intensity-factor where low=1, moderate=1.5) must NOT exceed ${Math.round(maxLoad)}. ${days} sessions of max ${mins} min on these dates: ${dateOptions.join(", ")}. Intensity only "low" or "moderate". 3-5 exercises each. Every session needs a "fallback" 10-minute version with 2-3 exercises. Use ONLY exercise ids from:\n${compact}\n\nThe rationale MUST reference what actually happened last week. Return STRICT JSON: {"rationale":"...","sessions":[{"scheduled_date":"YYYY-MM-DD","title":"...","duration_min":N,"intensity":"low|moderate","exercises":[{"id":"...","sets":N,"reps":"..."}],"fallback":{"duration_min":10,"exercises":[...]}}]}`;

      let plan = parseJson(await llm([{ role: "user", content: basePrompt }], { jsonMode: true }).catch(() => null));
      let violation = validatePlan(plan, mins, libraryIds, maxLoad);
      if (violation) {
        plan = parseJson(await llm([{ role: "user", content: basePrompt + `\n\nYour previous attempt violated: ${violation}. Fix it.` }], { jsonMode: true }).catch(() => null));
        violation = validatePlan(plan, mins, libraryIds, maxLoad);
      }
      if (violation) {
        // Deterministic fallback: last week's prescription, 10% lighter, shifted +7 days
        const base = lastSessions.filter((s) => Array.isArray(s.exercise_ids) && s.exercise_ids.length).slice(0, days);
        plan = {
          rationale: `Holding close to last week's structure, 10% lighter — ${completed}/${total} sessions happened, so we consolidate the habit before adding anything. (auto-generated)`,
          sessions: base.map((s, i) => ({
            scheduled_date: dateOptions[i] || dPlus(1 + i * 2, p.tz),
            title: s.title, duration_min: Math.max(15, Math.round(s.duration_min * 0.9)),
            intensity: "low", exercises: s.exercise_ids, fallback: s.fallback || { duration_min: 10, exercises: s.exercise_ids.slice(0, 2) },
          })),
        };
        if (!plan.sessions.length) { results.push({ user: userId, skipped: "no base sessions for fallback" }); continue; }
      }

      await sbPatch(`plans?user_id=eq.${userId}&status=eq.active`, { status: "superseded" });
      const planId = uuid();
      await sbWrite("plans", { id: planId, user_id: userId, week_start: dPlus(1, p.tz), status: "active", rationale: plan.rationale });
      const rows = plan.sessions.map((s) => ({
        id: uuid(), plan_id: planId, user_id: userId, scheduled_date: s.scheduled_date, title: s.title,
        duration_min: s.duration_min, intensity: s.intensity, exercise_ids: s.exercises, fallback: s.fallback, status: "planned",
      }));
      await sbWrite("sessions", rows);

      const cards = rows.map((r) => ({
        id: r.id, title: r.title, duration_min: r.duration_min, intensity: r.intensity,
        exercises: (r.exercise_ids || []).map((e) => ({ name: nameById[e.id] || e.id, detail: e.sets ? `${e.sets} × ${e.reps ?? ""}`.trim() : undefined, thumbnail: imgById[e.id] || undefined })),
      }));
      const lines = plan.sessions.map((s) => `• ${s.scheduled_date} — ${s.title} (${s.duration_min} min, ${s.intensity})`).join("\n");
      await sbWrite("messages", [{ user_id: userId, role: "coach", content: `Your new week is ready 🗓️\n\n${lines}\n\nWhy this week looks like this: ${plan.rationale}\n\nWhen and where will you do the first one?`, cards }]);

      results.push({ user: userId, plan: planId, sessions: rows.length, adherence: Math.round(adherence * 100) + "%", factor });
    } catch (e) {
      results.push({ user: p.user_id, error: (e && e.message) || String(e) });
    }
  }
  return [{ json: { ran: users.length, results } }];
} catch (err) {
  return [{ json: { error: (err && err.message) || String(err), results } }];
}
