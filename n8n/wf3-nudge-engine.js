// TrainAnyway — WF3 Nudge Engine (n8n Code node)
// Triggers: every-30-min schedule + manual webhook POST /webhook/trainanyway-wf3-run
// {user_id, force?} for testing/demo ("demo: fire nudge").
// Decides WHO to nudge (candidates), WHETHER it's allowed (cadence + quiet hours,
// R7), in WHAT style (motivation weights), writes the outcome-tracking row, and
// delivers via Telegram (fallback: in-app coach message).

const CONFIG = {
  SUPABASE_URL: "https://qxujporetyhylobkemqc.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "<<PASTE_SUPABASE_SERVICE_ROLE_KEY>>",
  GROQ_API_KEY: "<<PASTE_GROQ_API_KEY>>",
  OPENROUTER_API_KEY: "<<PASTE_OPENROUTER_API_KEY>>",
  GROQ_MODEL: "llama-3.3-70b-versatile",
  OPENROUTER_MODEL: "meta-llama/llama-3.3-70b-instruct:free",
  TELEGRAM_BOT_TOKEN: "<<PASTE_TELEGRAM_BOT_TOKEN>>",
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
  const payload = (model) => ({ model, messages, max_tokens: opts.maxTokens || 120, temperature: opts.temperature ?? 0.8 });
  try {
    const r = await http({ method: "POST", url: "https://api.groq.com/openai/v1/chat/completions", headers: { Authorization: `Bearer ${CONFIG.GROQ_API_KEY}`, "Content-Type": "application/json" }, body: payload(CONFIG.GROQ_MODEL) });
    return r.choices[0].message.content;
  } catch (e) {
    const r = await http({ method: "POST", url: "https://openrouter.ai/api/v1/chat/completions", headers: { Authorization: `Bearer ${CONFIG.OPENROUTER_API_KEY}`, "Content-Type": "application/json" }, body: payload(CONFIG.OPENROUTER_MODEL) });
    return r.choices[0].message.content;
  }
};

const GUILT = /you failed|no excuses|you should have|disappointed|lazy|pathetic|your fault/i;
const CANNED = {
  streak: "Your week streak is alive — one session today keeps the chain unbroken 🔗",
  progress: "Every session logged is a data point trending up. Today's is waiting 📈",
  encouragement: "No perfect workout needed today — just showing up counts. You've got this 💪",
  accountability: "Checking in, coach's orders: today's session is on the board. Shall we?",
};

const dPlus = (n, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Asia/Kolkata" }).format(new Date(Date.now() + n * 86400000));
const localHM = (tz) => {
  const s = new Intl.DateTimeFormat("en-GB", { timeZone: tz || "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
};
const toMin = (hm) => { const [h, m] = String(hm || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const inQuietHours = (profile) => {
  const q = profile.quiet_hours || { start: "21:30", end: "07:30" };
  const now = localHM(profile.tz), s = toMin(q.start), e = toMin(q.end);
  return s > e ? now >= s || now < e : now >= s && now < e;
};
const pickStyle = (weights) => {
  const w = weights || { streak: 0.25, progress: 0.25, encouragement: 0.25, accountability: 0.25 };
  let r = Math.random() * (w.streak + w.progress + w.encouragement + w.accountability || 1);
  for (const k of ["streak", "progress", "encouragement", "accountability"]) { r -= w[k] || 0; if (r <= 0) return k; }
  return "encouragement";
};

const tgSend = (chatId, text) =>
  http({ method: "POST", url: `https://api.telegram.org/bot${CONFIG.TELEGRAM_BOT_TOKEN}/sendMessage`, headers: { "Content-Type": "application/json" }, body: { chat_id: chatId, text } });

// ===== Main =====
const results = [];
try {
  const inp = $input.first().json;
  // Schedule ticks carry no HTTP headers; a webhook call ("Manual Run") does,
  // and must present the shared secret — otherwise anyone could fire it.
  if (inp.headers && !isInternalCall(inp)) return [{ json: { ok: false, error: "unauthorized" } }];
  const forceUser = inp.body && inp.body.user_id;
  const force = Boolean(inp.body && inp.body.force);
  const nowIso = new Date().toISOString();
  const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();

  // --- Outcome tracking pass (runs every tick): did a nudge lead to a workout within 6h?
  const pending = await sbGet(`nudges?outcome=is.null&sent_at=lt.${encodeURIComponent(hoursAgo(6))}&select=id,user_id,sent_at&limit=50`);
  for (const n of pending || []) {
    const done = await sbGet(`sessions?user_id=eq.${n.user_id}&completed_at=gte.${encodeURIComponent(n.sent_at)}&status=in.(done,partial)&select=id&limit=1`);
    await sbPatch(`nudges?id=eq.${n.id}`, { outcome: (done || []).length > 0, outcome_at: nowIso });
  }

  // --- Candidate selection
  const users = forceUser
    ? await sbGet(`profiles?user_id=eq.${forceUser}&select=*`)
    : await sbGet(`profiles?par_q_status=eq.passed&onboarding_step=gte.100&select=*`);

  for (const p of users || []) {
    try {
      const userId = p.user_id;
      const today = dPlus(0, p.tz);

      // --- Motivation weight adaptation (the learning loop) ---
      // Runs nightly (03:00–03:30 local) or in force mode. Success rate per style
      // from nudge outcomes (Laplace-smoothed), weight ∝ s², floor 0.10.
      const hm = localHM(p.tz);
      if (force || (hm >= 180 && hm < 210)) {
        const hist = await sbGet(`nudges?user_id=eq.${userId}&outcome=not.is.null&select=style,outcome&limit=200`);
        if ((hist || []).length >= 8) {
          const styles = ["streak", "progress", "encouragement", "accountability"];
          const raw = {};
          for (const st of styles) {
            const rows = hist.filter((n) => n.style === st);
            const s = (rows.filter((n) => n.outcome).length + 1) / (rows.length + 2);
            raw[st] = s * s;
          }
          const sum = styles.reduce((a, k) => a + raw[k], 0) || 1;
          const w = {};
          for (const st of styles) w[st] = Math.max(0.1, +(raw[st] / sum).toFixed(2));
          const norm = styles.reduce((a, k) => a + w[k], 0);
          for (const st of styles) w[st] = +(w[st] / norm).toFixed(2);
          await sbPatch(`profiles?user_id=eq.${userId}`, { motivation_weights: w });
          p.motivation_weights = w;
          results.push({ user: userId, adapted: w, samples: hist.length });
        }
      }

      // Cadence gates (R7) — force mode (demo) bypasses
      if (!force) {
        if (inQuietHours(p)) { results.push({ user: userId, skipped: "quiet hours" }); continue; }
        const recent = await sbGet(`nudges?user_id=eq.${userId}&sent_at=gte.${encodeURIComponent(hoursAgo(16))}&order=sent_at.desc&select=sent_at,type`);
        if ((recent || []).length >= 2) { results.push({ user: userId, skipped: "max 2/day" }); continue; }
        if (recent && recent[0] && recent[0].sent_at > hoursAgo(4)) { results.push({ user: userId, skipped: "<4h since last" }); continue; }
      }

      // Pick a nudge type by priority
      let type = null, context = "";
      const todaySessions = await sbGet(`sessions?user_id=eq.${userId}&scheduled_date=eq.${today}&select=id,title,status,duration_min`);
      const plans = await sbGet(`plans?user_id=eq.${userId}&status=eq.active&order=created_at.desc&limit=1&select=id,created_at,rationale`);
      const sentToday = await sbGet(`nudges?user_id=eq.${userId}&sent_at=gte.${encodeURIComponent(hoursAgo(16))}&select=type`);
      const sentTypes = new Set((sentToday || []).map((n) => n.type));

      const planned = (todaySessions || []).filter((s) => s.status === "planned");
      if (plans && plans[0] && plans[0].created_at > hoursAgo(24) && !sentTypes.has("plan_ready")) {
        const after = await sbGet(`nudges?user_id=eq.${userId}&type=eq.plan_ready&sent_at=gte.${encodeURIComponent(plans[0].created_at)}&select=id&limit=1`);
        if (!(after || []).length) { type = "plan_ready"; context = "their new weekly plan just landed"; }
      }
      if (!type && planned.length && !p.recovery_flag && !sentTypes.has("workout_reminder")) {
        type = "workout_reminder";
        context = `today's session "${planned[0].title}" (${planned[0].duration_min} min) is still open`;
      }
      // Silence re-engagement: quiet for 3+ days -> one warm, tiny-ask nudge per 72h
      if (!type && !p.recovery_flag) {
        const lastMsg = await sbGet(`messages?user_id=eq.${userId}&order=id.desc&limit=1&select=created_at`);
        const lastAt = lastMsg && lastMsg[0] ? lastMsg[0].created_at : null;
        if (!lastAt || lastAt < hoursAgo(72)) {
          const re = await sbGet(`nudges?user_id=eq.${userId}&type=eq.re_engagement&sent_at=gte.${encodeURIComponent(hoursAgo(72))}&select=id&limit=1`);
          if (!(re || []).length) {
            type = "re_engagement";
            context = "they have been quiet for 3+ days — be warm, zero guilt, make the smallest possible ask (one 10-minute session, or just say hi)";
          }
        }
      }
      if (!type && !force) { results.push({ user: userId, skipped: "no candidate" }); continue; }
      if (!type) { type = planned.length ? "workout_reminder" : "encouragement_ping"; context = planned.length ? `today's session "${planned[0].title}" is open` : "general encouragement (demo)"; }

      // Style + content
      const style = pickStyle(p.motivation_weights);
      let text;
      try {
        text = (await llm([
          { role: "system", content: `Write ONE short nudge message (max 160 chars) for a fitness app user named ${p.name || "there"}. Motivational style: ${style} (streak=don't break the chain, progress=numbers going up, encouragement=warm support, accountability=coach checking in). Context: ${context}. Goal: "${p.goal}". Never guilt, never shame, no "you should have". One emoji max. Output only the message.` },
        ])).trim().replace(/^["']|["']$/g, "").slice(0, 200);
      } catch (e) { text = null; }
      if (!text || GUILT.test(text)) text = CANNED[style];

      // Deliver: Telegram if linked, else in-app coach message
      let channel = "in_app";
      if (p.telegram_chat_id) {
        try { await tgSend(p.telegram_chat_id, text); channel = "telegram"; }
        catch (e) { channel = "in_app"; }
      }
      if (channel === "in_app") {
        await sbWrite("messages", [{ user_id: userId, role: "coach", content: text, cards: [] }]);
      }
      await sbWrite("nudges", { user_id: userId, type, channel, style, content: text });
      results.push({ user: userId, type, style, channel, text });
    } catch (e) {
      results.push({ user: p.user_id, error: (e && e.message) || String(e) });
    }
  }
  return [{ json: { checked: (users || []).length, outcomesUpdated: (pending || []).length, results } }];
} catch (err) {
  return [{ json: { error: (err && err.message) || String(err), results } }];
}
