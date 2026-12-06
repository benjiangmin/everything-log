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
//     expect?: [{ lk_id, place?, arrived_at?, departed_at?, gone? }] }  (gone: no stop left)                           (times: within a minute)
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
// "now-3h", "now+10m": times relative to when the test runs (for what looks at now(): jobs
// starting and ending).
const NOW = Date.now();
const rel = (x) =>
  typeof x === "string" && /^now([+-]\d+(\.\d+)?[hm])?$/.test(x)
    ? new Date(NOW + (x.length > 3 ? Number(x.slice(3, -1)) * (x.endsWith("h") ? 3600e3 : 60e3) : 0)).toISOString()
    : Array.isArray(x) ? x.map(rel) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, rel(v)])) : x;
for (const f of files) {
  for (const c of rel(JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")))) {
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
        // Jobs (with their places by name), calendar events, and entries already there.
        const jobs = {};
        for (const j of c.jobs ?? []) {
          const r = await tx.query(`insert into activities (name, places, start_mode, stop_at_event_end, stop_on_commute) values ($1, $2, $3, $4, $5) returning id`, [
            j.name, j.places ? j.places.map(idOf) : null, j.start_mode ?? null, j.stop_at_event_end ?? null, j.stop_on_commute ?? null,
          ]);
          jobs[j.name] = r.rows[0].id;
        }
        for (const [i, e] of (c.events ?? []).entries())
          await tx.query(`insert into calendar_events (id, title, starts_at, ends_at, all_day, location, lat, lng) values ($1, $2, $3, $4, false, $5, $6, $7)`, [
            e.id ?? `test:${i}`, e.title, e.starts_at, e.ends_at, e.location ?? null, e.lat ?? null, e.lng ?? null,
          ]);
        for (const b of c.blocks ?? []) await tx.query(`insert into blocks (started_at, ended_at, activity_id, source) values ($1, $2, $3, $4)`, [b.started_at, b.ended_at ?? null, jobs[b.job], b.source ?? "manual"]);
        if (c.sync) {
          const stops = c.sync.stops.map((s) => ({ ...s, bldg: s.bldg?.startsWith("place:") ? `place:${idOf(s.bldg.slice(6))}` : s.bldg }));
          await tx.query(`select sync_locokit_visits($1, $2::jsonb)`, [c.sync.from, JSON.stringify(stops)]);
        }
        // Steps, in order ({now-8m} in one: that time; {place:<name>}: that place's id).
        // ("sync:<name>" in run: play in the phone's send c[<name>], like sync: below.)
        for (const step of c.run ?? []) {
          if (step.startsWith("sync:")) {
            const stops = c[step.slice(5)].map((s) => ({ ...s, bldg: s.bldg?.startsWith("place:") ? `place:${idOf(s.bldg.slice(6))}` : s.bldg }));
            await tx.query(`select sync_locokit_visits($1, $2::jsonb)`, [stops[0].arrived, JSON.stringify(stops)]);
            continue;
          }
          const sql = step;
          await tx.query(sql.replace(/\{(now[^}]*)\}/g, (_, t) => `'${rel(t)}'`).replace(/\{place:([^}]+)\}/g, (_, n) => `'${idOf(n)}'`));
        }
        if (c.expect_blocks) {
          const got = (await tx.query(`select a.name, b.started_at, b.ended_at from blocks b join activities a on a.id = b.activity_id where b.source <> 'location' order by b.started_at`)).rows;
          const show = (b) => `${b.name} ${new Date(b.started_at).toISOString().slice(11, 16)}–${b.ended_at ? new Date(b.ended_at).toISOString().slice(11, 16) : "now"}`;
          const near2 = (a, b) => Math.abs(+new Date(a) - +new Date(b)) <= 90_000;
          const ok =
            got.length === c.expect_blocks.length &&
            c.expect_blocks.every((e, i) => got[i].name === e.job && (!e.started_at || near2(got[i].started_at, e.started_at)) && (e.ended_at === undefined || (e.ended_at === "open" ? !got[i].ended_at : got[i].ended_at && near2(got[i].ended_at, e.ended_at))));
          if (!ok) problems.push(`entries: ${got.map(show).join(", ") || "none"}; wanted ${c.expect_blocks.map((e) => `${e.job} ${e.started_at ? new Date(e.started_at).toISOString().slice(11, 16) : "?"}–${e.ended_at === "open" ? "now" : e.ended_at ? new Date(e.ended_at).toISOString().slice(11, 16) : "?"}`).join(", ")}`);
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
          if (e.gone) {
            if (v) problems.push(`${e.lk_id}: still a stop${v.place_name ? ` (at ${v.place_name})` : ""}, wanted none`);
            continue;
          }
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
