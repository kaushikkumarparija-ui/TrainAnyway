// Seeds the `exercises` table from free-exercise-db (github.com/yuhonas/free-exercise-db).
// Idempotent: upserts on id. Already run once on 2026-07-06 via Supabase MCP (157 rows).
//
// Usage:
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<key> node seed/seed-exercises.mjs

const SRC = "https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json";
const IMG_BASE = "https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/";

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !KEY) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const EQUIP = new Set(["body only", "dumbbell", "barbell"]);
const CATS = new Set(["strength", "stretching", "cardio", "plyometrics"]);
const LEVELS = new Set(["beginner", "intermediate"]);
const CAP_PER_GROUP = 14;

// R9 contraindication heuristics — deterministic, reviewed by hand.
function tags(x) {
  const t = new Set();
  const n = x.name.toLowerCase();
  if (x.category === "plyometrics" || /jump|hop|bound|burpee|skip/.test(n)) { t.add("knee"); t.add("impact"); }
  if (/squat|lunge|step-up|leg press|pistol/.test(n)) t.add("knee");
  if (/overhead|shoulder press|push press|military|arnold|upright row|handstand/.test(n)) t.add("shoulder");
  if (/deadlift|good morning|bent over|bent-over|hyperextension|superman|clean|snatch/.test(n)
      || (x.primaryMuscles || []).includes("lower back")) t.add("lower_back");
  return [...t];
}

const all = await (await fetch(SRC)).json();

const candidates = all.filter(x =>
  EQUIP.has(x.equipment) && CATS.has(x.category) && LEVELS.has(x.level) &&
  (x.images || []).length > 0 && (x.instructions || []).join(" ").length > 40
);

const byGroup = {};
for (const x of candidates) {
  const g = (x.primaryMuscles && x.primaryMuscles[0]) || x.category;
  (byGroup[g] = byGroup[g] || []).push(x);
}
const picked = [];
for (const g of Object.keys(byGroup).sort()) {
  const arr = byGroup[g].sort((a, b) =>
    (a.level === b.level ? a.name.localeCompare(b.name) : a.level === "beginner" ? -1 : 1));
  picked.push(...arr.slice(0, CAP_PER_GROUP));
}

const rows = picked.map(x => ({
  id: x.id,
  name: x.name,
  muscle_group: (x.primaryMuscles && x.primaryMuscles[0]) || x.category,
  equipment: x.equipment === "body only" ? "none" : x.equipment,
  difficulty: x.level,
  instructions: (x.instructions || []).join(" ").slice(0, 700),
  image_url: IMG_BASE + x.images[0],
  contraindication_tags: tags(x),
}));

for (let i = 0; i < rows.length; i += 50) {
  const res = await fetch(`${URL}/rest/v1/exercises`, {
    method: "POST",
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify(rows.slice(i, i + 50)),
  });
  if (!res.ok) {
    console.error(`Batch ${i / 50 + 1} failed: ${res.status} ${await res.text()}`);
    process.exit(1);
  }
}
console.log(`Seeded ${rows.length} exercises.`);
