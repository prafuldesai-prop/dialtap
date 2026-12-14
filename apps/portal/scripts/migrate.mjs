// Applies supabase/migrations/*.sql to the database in SUPABASE_DB_URL (apps/portal/.env.local), once each.
// Usage: npm run db:migrate
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
const envFile = join(here, "..", ".env.local");
for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}
const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error("SUPABASE_DB_URL is empty in apps/portal/.env.local");
  process.exit(1);
}

const dir = join(here, "..", "..", "..", "supabase", "migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
// Split by hand: Supabase passwords often contain # / + & which break URL parsing.
function parseDbUrl(u) {
  const m = u.match(/^postgres(?:ql)?:\/\/([^:]+):(.*)@([^@:\/]+)(?::(\d+))?\/([^?]+)/);
  if (!m) throw new Error("SUPABASE_DB_URL is not in the form postgresql://user:password@host:port/db");
  return { user: m[1], password: m[2], host: m[3], port: Number(m[4] ?? 5432), database: m[5] };
}
const client = new pg.Client({ ...parseDbUrl(url), ssl: { rejectUnauthorized: false } });
await client.connect();
await client.query("create table if not exists public._migrations (name text primary key, applied_at timestamptz default now())");
await client.query("alter table public._migrations enable row level security");
const done = new Set((await client.query("select name from public._migrations")).rows.map((r) => r.name));
for (const f of files) {
  if (done.has(f)) { console.log(`skip  ${f}`); continue; }
  const sql = readFileSync(join(dir, f), "utf8");
  try {
    await client.query("begin");
    await client.query(sql);
    await client.query("insert into public._migrations (name) values ($1)", [f]);
    await client.query("commit");
    console.log(`apply ${f}`);
  } catch (e) {
    await client.query("rollback");
    console.error(`FAILED ${f}: ${e.message}`);
    process.exit(1);
  }
}
await client.end();
console.log("database up to date");
