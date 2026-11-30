// TrainAnyway — WF4 Telegram Gateway (n8n Code node)
// Trigger: webhook POST /webhook/trainanyway-telegram (set as the bot's webhook via
// Telegram setWebhook). Handles: /start <token> account linking, and inbound chat
// messages which are routed through WF1 (the coach brain) and answered in Telegram.

const CONFIG = {
  SUPABASE_URL: "https://qxujporetyhylobkemqc.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "<<PASTE_SUPABASE_SERVICE_ROLE_KEY>>",
  TELEGRAM_BOT_TOKEN: "<<PASTE_TELEGRAM_BOT_TOKEN>>",
  WF1_WEBHOOK: "<<PASTE_WF1_WEBHOOK_URL>>",
  INTERNAL_SECRET: "<<PASTE_N8N_INTERNAL_SECRET>>",
  TELEGRAM_WEBHOOK_SECRET: "<<PASTE_TELEGRAM_WEBHOOK_SECRET>>",
};

// Telegram sends the secret_token given to setWebhook (n8n/deploy.mjs) in this
// header on every update. Anything without it didn't come from Telegram.
// An unfilled placeholder or short secret never matches, so it fails closed.
const fromTelegram = (inp) => {
  const s = CONFIG.TELEGRAM_WEBHOOK_SECRET;
  if (!s || s.startsWith("<<") || s.length < 16) return false;
  const got = (inp.headers || {})["x-telegram-bot-api-secret-token"];
  return typeof got === "string" && got === s;
};

const http = (opts) => this.helpers.httpRequest({ json: true, ...opts });
const sbHeaders = { apikey: CONFIG.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${CONFIG.SUPABASE_SERVICE_ROLE_KEY}` };
const sbGet = (q) => http({ method: "GET", url: `${CONFIG.SUPABASE_URL}/rest/v1/${q}`, headers: sbHeaders });
const sbPatch = (q, body) => http({ method: "PATCH", url: `${CONFIG.SUPABASE_URL}/rest/v1/${q}`, headers: { ...sbHeaders, "Content-Type": "application/json", Prefer: "return=representation" }, body });
const tgSend = (chatId, text) =>
  http({ method: "POST", url: `https://api.telegram.org/bot${CONFIG.TELEGRAM_BOT_TOKEN}/sendMessage`, headers: { "Content-Type": "application/json" }, body: { chat_id: chatId, text } });

try {
  const inp = $input.first().json;
  if (!fromTelegram(inp)) return [{ json: { ok: false, error: "unauthorized" } }];
  const update = inp.body ?? inp;
  const msg = update.message;
  if (!msg || !msg.chat) return [{ json: { ok: true, ignored: true } }];
  const chatId = String(msg.chat.id);
  const text = String(msg.text || "").trim();

  // --- Account linking: /start <one-time-token>
  const startMatch = text.match(/^\/start(?:\s+(\S+))?/);
  if (startMatch) {
    const token = startMatch[1];
    if (token) {
      const rows = await sbGet(`link_tokens?token=eq.${encodeURIComponent(token)}&used=eq.false&select=*`);
      if (rows && rows.length) {
        await sbPatch(`profiles?user_id=eq.${rows[0].user_id}`, { telegram_chat_id: chatId });
        await sbPatch(`link_tokens?token=eq.${encodeURIComponent(token)}`, { used: true });
        await tgSend(chatId, "You're connected ✅ I'll send your nudges here, and you can chat with me directly — try asking about today's session. Training adapts to your life now, not the other way around. 💪");
        return [{ json: { ok: true, linked: rows[0].user_id } }];
      }
    }
    await tgSend(chatId, "Hey! To connect your TrainAnyway account, open the app → Settings → Connect Telegram. That gives you a magic link that lands right back here.");
    return [{ json: { ok: true, linked: false } }];
  }

  // --- Inbound chat: route through the coach brain (WF1) and reply here
  // Newest profile wins: the demo user (Maya) shares the presenter's chat_id for
  // outbound nudges, but inbound chat must route to the presenter's real account.
  const profs = await sbGet(`profiles?telegram_chat_id=eq.${encodeURIComponent(chatId)}&select=user_id&order=created_at.desc&limit=1`);
  if (!profs || !profs.length) {
    await tgSend(chatId, "I don't recognize this Telegram yet — open the TrainAnyway app → Settings → Connect Telegram to link it.");
    return [{ json: { ok: true, unknown: true } }];
  }
  const userId = profs[0].user_id;
  let reply = "I'm having a slow moment — try again in a minute.";
  let hasCards = false;
  try {
    const r = await http({ method: "POST", url: CONFIG.WF1_WEBHOOK, headers: { "Content-Type": "application/json", "x-trainanyway-secret": CONFIG.INTERNAL_SECRET }, body: { user_id: userId, message: text } });
    reply = r.reply || reply;
    hasCards = Array.isArray(r.cards) && r.cards.length > 0;
  } catch (e) { /* keep fallback reply */ }
  await tgSend(chatId, reply + (hasCards ? "\n\n📱 Open the app to see your session cards." : ""));
  return [{ json: { ok: true, user: userId } }];
} catch (err) {
  return [{ json: { ok: true, error: (err && err.message) || String(err) } }];
}
