// Deploys all TrainAnyway workflows to the n8n instance from the repo sources,
// injecting secrets from ../.env into the CONFIG placeholders. Idempotent:
// creates workflows that don't exist (by name), updates ones that do, activates all.
//
// Usage:  node n8n/deploy.mjs          (from the repo root)
//         node n8n/deploy.mjs wf3      (deploy a single workflow)

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  fs.readFileSync(path.join(dir, "..", ".env"), "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])
);

if (!env.N8N_BASE_URL) throw new Error("Set N8N_BASE_URL in .env (e.g. https://your-n8n-host)");
const BASE = `${env.N8N_BASE_URL.replace(/\/+$/, "")}/api/v1`;
if (!env.N8N_INTERNAL_SECRET || env.N8N_INTERNAL_SECRET.length < 16)
  throw new Error("Set N8N_INTERNAL_SECRET in .env (16+ random chars, e.g. `openssl rand -hex 24`)");
// Telegram only allows A-Z a-z 0-9 _ - in a webhook secret_token (1–256 chars).
if (!/^[A-Za-z0-9_-]{16,256}$/.test(env.TELEGRAM_WEBHOOK_SECRET || ""))
  throw new Error("Set TELEGRAM_WEBHOOK_SECRET in .env (16+ chars of A-Z a-z 0-9 _ -, e.g. `openssl rand -hex 24`)");
const H ={ "X-N8N-API-KEY": env.N8N_API_KEY, "Content-Type": "application/json" };

const inject = (code) =>
  code
    .replace(/<<PASTE_SUPABASE_SERVICE_ROLE_KEY>>/g, env.SUPABASE_SERVICE_ROLE_KEY)
    .replace(/<<PASTE_GROQ_API_KEY>>/g, env.GROQ_API_KEY)
    .replace(/<<PASTE_OPENROUTER_API_KEY>>/g, env.OPENROUTER_API_KEY)
    .replace(/<<PASTE_TELEGRAM_BOT_TOKEN>>/g, env.TELEGRAM_BOT_TOKEN)
    .replace(/<<PASTE_WF1_WEBHOOK_URL>>/g, env.N8N_CHAT_WEBHOOK_URL)
    .replace(/<<PASTE_N8N_INTERNAL_SECRET>>/g, env.N8N_INTERNAL_SECRET)
    .replace(/<<PASTE_TELEGRAM_WEBHOOK_SECRET>>/g, env.TELEGRAM_WEBHOOK_SECRET);

const webhook = (name, path_, responseMode, pos) => ({
  parameters: { httpMethod: "POST", path: path_, responseMode, options: {} },
  id: crypto.randomUUID(), name, type: "n8n-nodes-base.webhook", typeVersion: 2, position: pos, webhookId: path_,
});
const schedule = (name, rule, pos) => ({
  parameters: { rule }, id: crypto.randomUUID(), name, type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: pos,
});
const codeNode = (name, file, pos) => ({
  parameters: { jsCode: inject(fs.readFileSync(path.join(dir, file), "utf8")) },
  id: crypto.randomUUID(), name, type: "n8n-nodes-base.code", typeVersion: 2, position: pos,
});
const respondNode = (name, pos) => ({
  parameters: { respondWith: "firstIncomingItem", options: {} },
  id: crypto.randomUUID(), name, type: "n8n-nodes-base.respondToWebhook", typeVersion: 1.1, position: pos,
});

const WORKFLOWS = {
  wf1: () => ({
    name: "WF1 — Chat Agent",
    nodes: [
      webhook("Chat Webhook", "trainanyway-chat", "responseNode", [0, 0]),
      codeNode("Coach Brain", "wf1-coach-brain.js", [240, 0]),
      respondNode("Respond", [480, 0]),
    ],
    connections: {
      "Chat Webhook": { main: [[{ node: "Coach Brain", type: "main", index: 0 }]] },
      "Coach Brain": { main: [[{ node: "Respond", type: "main", index: 0 }]] },
    },
  }),
  wf2: () => ({
    name: "WF2 — Plan Engine",
    nodes: [
      schedule("Hourly", { interval: [{ field: "hours", hoursInterval: 1 }] }, [0, -100]),
      webhook("Manual Run", "trainanyway-wf2-run", "lastNode", [0, 100]),
      codeNode("Plan Engine", "wf2-plan-engine.js", [260, 0]),
    ],
    connections: {
      Hourly: { main: [[{ node: "Plan Engine", type: "main", index: 0 }]] },
      "Manual Run": { main: [[{ node: "Plan Engine", type: "main", index: 0 }]] },
    },
  }),
  wf3: () => ({
    name: "WF3 — Nudge Engine",
    nodes: [
      schedule("Every 30 min", { interval: [{ field: "minutes", minutesInterval: 30 }] }, [0, -100]),
      webhook("Manual Run", "trainanyway-wf3-run", "lastNode", [0, 100]),
      codeNode("Nudge Engine", "wf3-nudge-engine.js", [260, 0]),
    ],
    connections: {
      "Every 30 min": { main: [[{ node: "Nudge Engine", type: "main", index: 0 }]] },
      "Manual Run": { main: [[{ node: "Nudge Engine", type: "main", index: 0 }]] },
    },
  }),
  wf4: () => ({
    name: "WF4 — Telegram Gateway",
    nodes: [
      webhook("Telegram In", "trainanyway-telegram", "lastNode", [0, 0]),
      codeNode("Telegram Gateway", "wf4-telegram.js", [260, 0]),
    ],
    connections: {
      "Telegram In": { main: [[{ node: "Telegram Gateway", type: "main", index: 0 }]] },
    },
  }),
};

const only = process.argv[2];
const existing = (await (await fetch(`${BASE}/workflows`, { headers: H })).json()).data || [];

for (const [key, make] of Object.entries(WORKFLOWS)) {
  if (only && key !== only) continue;
  const def = make();
  const body = JSON.stringify({ name: def.name, nodes: def.nodes, connections: def.connections, settings: { executionOrder: "v1" } });
  const found = existing.find((w) => w.name === def.name);
  let id = found && found.id;
  if (id) {
    const r = await fetch(`${BASE}/workflows/${id}`, { method: "PUT", headers: H, body });
    console.log(`${def.name}: update ${r.status}${r.status !== 200 ? " " + (await r.text()).slice(0, 200) : ""}`);
  } else {
    const r = await fetch(`${BASE}/workflows`, { method: "POST", headers: H, body });
    const j = await r.json();
    id = j.id;
    console.log(`${def.name}: create ${r.status} id=${id || JSON.stringify(j).slice(0, 150)}`);
  }
  if (id) {
    const act = await (await fetch(`${BASE}/workflows/${id}/activate`, { method: "POST", headers: H })).json();
    console.log(`${def.name}: active=${act.active ?? act.message}`);
  }
}

// Point the bot at WF4 with the same secret WF4 checks. Telegram then sends it
// as the X-Telegram-Bot-Api-Secret-Token header on every update, so WF4 can
// drop requests that didn't come from Telegram. Other webhook settings
// (allowed_updates etc.) are left as they were.
if (!only || only === "wf4") {
  const url = `${env.N8N_BASE_URL.replace(/\/+$/, "")}/webhook/trainanyway-telegram`;
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, secret_token: env.TELEGRAM_WEBHOOK_SECRET }),
  });
  const j = await r.json().catch(() => ({}));
  console.log(`Telegram setWebhook (with secret): ${j.ok ? "ok" : "FAILED " + (j.description || r.status)}`);
}
