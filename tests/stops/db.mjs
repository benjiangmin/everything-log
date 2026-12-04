import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "fs";
// Your Minute by Minute database, empty, in memory: every SQL file in supabase/minute-by-minute run
// in order on a real Postgres (PGlite), with what Supabase adds stood in for (its sign-in: you
// are ME; its scheduler).
import path from "path";
import { fileURLToPath } from "url";
const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/minute-by-minute");
export const ME = "00000000-0000-4000-8000-000000000001";
export async function load({ quiet = false } = {}) {
  const db = new PGlite({ extensions: { btree_gist, pgcrypto } });
  // What Supabase has that a plain Postgres doesn't: its sign-in schema (auth.uid() is "you"), roles.
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    insert into auth.users values ('${ME}', 'me@test');
    create table if not exists public._me (id uuid);
    insert into public._me values ('${ME}');
    create function auth.uid() returns uuid language sql stable as $$ select id from public._me limit 1 $$;
    create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create role authenticated; create role anon; create role service_role;
    create schema extensions;
    create publication supabase_realtime;
    create schema cron;
    create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text);
    create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
    create function cron.unschedule(id bigint) returns boolean language sql as $$ delete from cron.job where jobid = id returning true $$;
  `);
  // (MBM_SQL_UPTO=118: only up to that file, to see a case fail the way it did before a fix.)
  const upto = Number(process.env.MBM_SQL_UPTO ?? Infinity);
  const files = fs.readdirSync(DIR).filter((f) => /^\d{3}_.*\.sql$/.test(f) && Number(f.slice(0, 3)) <= upto).sort();
  const fails = [];
  for (const f of files) {
    try {
      await db.exec(fs.readFileSync(`${DIR}/${f}`, "utf8").replace(/create extension if not exists pg_cron;/g, ""));
    } catch (e) {
      fails.push(`${f}: ${String(e.message).split("\n")[0]}`);
    }
  }
  // (From 126 on, each file says it's been run: mbm_sql_runs, so what's run can be checked.)
  for (const f of files) if (Number(f.slice(0, 3)) >= 126 && !/insert into mbm_sql_runs/.test(fs.readFileSync(`${DIR}/${f}`, "utf8"))) fails.push(`${f}: doesn't record itself in mbm_sql_runs`);
  if (!quiet) console.log(fails.length ? fails.join("\n") : "all loaded");
  return { db, fails };
}
