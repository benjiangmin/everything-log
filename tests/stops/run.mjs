// The stop tests: your Supabase SQL on a real Postgres, empty but for each case's own places, dots
// and stops, then the phone's send played in (sync_locokit_visits, as your phone calls it) or one
// function asked, and checked: which place each stop got, when it starts and ends.
//
//   node tests/stops/run.mjs             every case
//   node tests/stops/run.mjs hamel       cases whose name has "hamel"
//
// The cases are your own places and days, so they're not in this repository: they're in
// MBM_FIXTURES/stops/*.json (default ../mbm-fixtures). Each file is a list of cases:
//   { name, places: [{ name, lat, lng, outline?, radius_m? }], misreads?: [{ place, lat, lng, spread_m }],
//     points?: [[at, lat, lng, acc, speed?, motion?]], visits?: [{ lk_id, arrived_at, departed_at, lat, lng, place?, pinned?, outline_of? }],
//     sync?: { from, stops: [{ id, arrived, departed, lat, lng, radius, bldg? }] },     ("place:<name>" in bldg: that place)
//     ask?: { sql, expect },                                                              (a query; "{place:<name>}" in it: that place's id)
//     expect?: [{ lk_id, place?, arrived_at?, departed_at? }] }                           (times: within a minute)
import fs from "fs";
import path from "path";
import { load } from "./db.mjs";

const DIR = path.join(process.env.MBM_FIXTURES ?? path.resolve("../mbm-fixtures"), "stops");
const only = process.argv.slice(2);
const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith(".json")).sort() : [];
if (!files.length) {
  console.log(`No cases in ${DIR}.`);
  process.exit(0);
}
const { db, fails } = await load({ quiet: true });
if (fails.length) console.log(`(SQL files that didn't load: ${fails.join("; ")})`);

let passed = 0, failed = 0; // prettier-ignore
for (const f of files) {
  for (const c of JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"))) {
    if (only.length && !only.some((o) => c.name.toLowerCase().includes(o.toLowerCase()))) continue;
    const problems = [];
    try {
      await db.transaction(async (tx) => {
        const ids = {};
        for (const p of c.places ?? []) {
          const r = await tx.query(`insert into places (name, lat, lng, outline, radius_m, outline_checked) values ($1, $2, $3, $4, $5, true) returning id`, [
            p.name, p.lat, p.lng, p.outline ? JSON.stringify(p.outline) : null, p.radius_m ?? 100,
          ]);
          ids[p.name] = r.rows[0].id;
        }
        const idOf = (n) => {
          if (!(n in ids)) throw new Error(`no place called ${n}`);
          return ids[n];
        };
        for (const m of c.misreads ?? []) await tx.query(`insert into place_misreads (place_id, lat, lng, spread_m) values ($1, $2, $3, $4)`, [idOf(m.place), m.lat, m.lng, m.spread_m]);
        for (const [at, lat, lng, acc, speed, motion] of c.points ?? [])
          await tx.query(`insert into points (at, lat, lng, accuracy_m, speed_mps, motion, source) values ($1, $2, $3, $4, $5, $6, 'locokit')`, [at, lat, lng, acc ?? null, speed ?? null, motion ?? null]);
        for (const v of c.visits ?? []) {
          const pl = v.place ? idOf(v.place) : null;
          await tx.query(
            `insert into visits (arrived_at, departed_at, lat, lng, accuracy_m, place_id, source, lk_id, pinned, outline, outline_checked)
             values ($1, $2, $3, $4, $5, $6, 'locokit', $7, $8, (select outline from places where id = $9), true)`,
            [v.arrived_at, v.departed_at, v.lat, v.lng, v.accuracy_m ?? 10, pl, v.lk_id, !!v.pinned, v.outline_of ? idOf(v.outline_of) : pl],
          );
        }
        if (c.sync) {
          const stops = c.sync.stops.map((s) => ({ ...s, bldg: s.bldg?.startsWith("place:") ? `place:${idOf(s.bldg.slice(6))}` : s.bldg }));
          await tx.query(`select sync_locokit_visits($1, $2::jsonb)`, [c.sync.from, JSON.stringify(stops)]);
        }
        if (c.ask) {
          const sql = c.ask.sql.replace(/\{place:([^}]+)\}/g, (_, n) => `'${idOf(n)}'`);
          const got = Object.values((await tx.query(sql)).rows[0] ?? {})[0];
          const want = typeof c.ask.expect === "string" && c.ask.expect.startsWith("place:") ? idOf(c.ask.expect.slice(6)) : c.ask.expect;
          const name = Object.entries(ids).find(([, id]) => id === got)?.[0];
          if (String(got) !== String(want)) problems.push(`asked: got ${name ?? JSON.stringify(got)}, wanted ${c.ask.expect}`);
        }
        const near = (a, b) => Math.abs(+new Date(a) - +new Date(b)) <= 60_000;
        for (const e of c.expect ?? []) {
          const r = await tx.query(`select v.*, p.name as place_name from visits v left join places p on p.id = v.place_id where v.lk_id = $1`, [e.lk_id]);
          const v = r.rows[0];
          if (!v) {
            problems.push(`${e.lk_id}: no stop`);
            continue;
          }
          if ("place" in e && (v.place_name ?? null) !== e.place) problems.push(`${e.lk_id}: at ${v.place_name ?? "no place"}, wanted ${e.place ?? "no place"}`);
          if (e.arrived_at && !near(v.arrived_at, e.arrived_at)) problems.push(`${e.lk_id}: arrived ${new Date(v.arrived_at).toISOString()}, wanted ${e.arrived_at}`);
          if (e.departed_at && !near(v.departed_at, e.departed_at)) problems.push(`${e.lk_id}: left ${v.departed_at ? new Date(v.departed_at).toISOString() : "not yet"}, wanted ${e.departed_at}`);
        }
        await tx.rollback();
      });
    } catch (err) {
      if (!/rollback/i.test(String(err))) problems.push(`error: ${String(err.message ?? err).split("\n")[0]}`);
    }
    if (problems.length) {
      failed++;
      console.log(`FAIL ${c.name}\n  ${problems.join("\n  ")}`);
    } else {
      passed++;
      console.log(`ok   ${c.name}`);
    }
  }
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
