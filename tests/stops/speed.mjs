// How long the phone's send takes, on your real days (the route test days: their stops and dots),
// so a change that makes it slow fails here, not on your phone (Dec 4: past the database's
// 8-second limit, nothing got in for an hour). Each day is sent twice: the first time works out
// every stop, the second only what's new (126).
//   node tests/stops/speed.mjs
// Budgets are for this in-memory Postgres, which runs several times slower than the real one.
import fs from "fs";
import path from "path";
import { load } from "./db.mjs";

const DIR = path.join(process.env.MBM_FIXTURES ?? path.resolve("../mbm-fixtures"), "routes");
const FIRST = 1500, AGAIN = 400; // ms, per day
const days = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort() : [];
if (!days.length) {
  console.log(`No days in ${DIR}.`);
  process.exit(0);
}
const { db } = await load({ quiet: true });
let slow = 0;
for (const f of days) {
  const d = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));
  await db.exec("delete from visits; delete from places; delete from points; delete from blocks;");
  const seen = new Set();
  for (const v of d.visits)
    if (v.placeId && !seen.has(v.placeId)) {
      seen.add(v.placeId);
      await db.query(`insert into places (id, name, lat, lng, outline, radius_m, outline_checked) values ($1, $2, $3, $4, $5, 100, true)`, [v.placeId, v.place ?? "p", v.lat, v.lng, v.outline ? JSON.stringify(v.outline) : null]);
    }
  for (let i = 0; i < d.points.length; i += 500)
    await db.query(
      `insert into points (at, lat, lng, accuracy_m, speed_mps, source) select (x->>0)::timestamptz, (x->>1)::float8, (x->>2)::float8, (x->>3)::float8, (x->>4)::float8, 'locokit' from jsonb_array_elements($1::jsonb) x on conflict do nothing`,
      [JSON.stringify(d.points.slice(i, i + 500).map((p) => [p.at, p.lat, p.lng, p.accuracy_m ?? 10, p.speed_mps ?? null]))],
    );
  const stops = d.visits.map((v, i) => ({ id: `V${i}`, arrived: v.arrived_at, departed: v.departed_at, lat: (v.gps ?? v).lat, lng: (v.gps ?? v).lng, radius: 10, bldg: v.placeId ? `place:${v.placeId}` : "none" }));
  const from = new Date(+new Date(stops[0].arrived) - 3600e3).toISOString();
  const send = async () => {
    const t = Date.now();
    await db.query(`select sync_locokit_visits($1, $2::jsonb)`, [from, JSON.stringify(stops)]);
    return Date.now() - t;
  };
  const a = await send(), b = await send(); // prettier-ignore
  const over = a > FIRST || b > AGAIN;
  if (over) slow++;
  console.log(`${over ? "SLOW" : "ok  "} ${f.slice(0, 10)}: ${stops.length} stops, ${d.points.length} dots: ${a} ms, again ${b} ms`);
}
console.log(`\n${days.length} days, ${slow} too slow (budget ${FIRST} ms, again ${AGAIN} ms)`);
process.exit(slow ? 1 : 0);
