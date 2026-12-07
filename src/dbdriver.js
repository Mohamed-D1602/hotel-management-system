// Database driver: one async interface over two engines.
//   - DATABASE_URL set  → PostgreSQL (e.g. Supabase), via `pg`
//   - otherwise         → SQLite file in DATA_DIR (local / offline use), via better-sqlite3
//
// Usage (always await):
//   await db.prepare(sql).get(...params)   → first row or undefined
//   await db.prepare(sql).all(...params)   → array of rows
//   await db.prepare(sql).run(...params)   → { lastInsertRowid, changes }
//   await db.exec(sqlScript)               → runs a multi-statement script
//   const tx = db.transaction(async (...args) => { ... }); await tx(...args)
//
// SQL is written once in a portable subset with `?` placeholders. For Postgres it is
// translated: ? → $n, datetime('now') → UTC text timestamp, INTEGER PRIMARY KEY → SERIAL,
// REAL → DOUBLE PRECISION, INSERT OR IGNORE → ON CONFLICT DO NOTHING, LIKE → ILIKE.
const path = require("path");
const fs = require("fs");
const { AsyncLocalStorage } = require("async_hooks");

// Common paste mistakes in DATABASE_URL: surrounding quotes or spaces, the variable
// name pasted in front ("DATABASE_URL=postgresql://..."), or a trailing semicolon.
function cleanDatabaseUrl(raw) {
  let v = String(raw || "").trim();
  v = v.replace(/^DATABASE_URL\s*=\s*/i, "").trim();
  v = v.replace(/^["'`]+|["'`;]+$/g, "").trim();
  return v;
}

// Explains what is wrong with a connection string without ever showing the password.
function describeDatabaseUrl(v) {
  if (!/^postgres(ql)?:\/\//i.test(v)) {
    // Never echo any part of the value: it may be a password pasted on its own.
    const kind = /^https?:\/\//i.test(v) ? "a web address (https://…)" : "something else (perhaps only the password)";
    return `DATABASE_URL must start with postgresql:// but it looks like ${kind}. ` +
      "Paste the whole Session pooler line from Supabase → Connect, with your password inside it.";
  }
  try {
    const u = new URL(v);
    const problems = [];
    if (/\[|\]/.test(v)) problems.push("it still contains [ ] brackets: replace [YOUR-PASSWORD] including the brackets");
    if (!u.password) problems.push("there is no password in it");
    if (!/pooler\.supabase\.com$/.test(u.hostname) && /supabase\.co$/.test(u.hostname))
      problems.push("it is the Direct connection; use the Session pooler line (Render can't reach the direct one)");
    return `DATABASE_URL → user ${u.username || "?"}, host ${u.hostname || "?"}, port ${u.port || "5432"}, database ${u.pathname.slice(1) || "?"}` +
      (problems.length ? `. Problem: ${problems.join("; ")}.` : "");
  } catch {
    return "DATABASE_URL is not a valid address. If your password has symbols like @ # / ?, generate a new one with letters and numbers only.";
  }
}

if (process.env.DATABASE_URL) process.env.DATABASE_URL = cleanDatabaseUrl(process.env.DATABASE_URL);
const USE_PG = !!process.env.DATABASE_URL;
const txStore = new AsyncLocalStorage();

// Tables whose primary key is not "id" (no RETURNING id on insert).
const NO_ID_TABLES = new Set(["sessions"]);

// ---------------------------------------------------------------- SQL translation (Postgres)
const NOW_TEXT = "to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')";

function toPg(sql) {
  let out = "";
  let n = 0;
  let quote = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      out += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'") { quote = c; out += c; continue; }
    if (c === "?") { out += "$" + (++n); continue; }
    out += c;
  }
  out = out
    .replace(/datetime\('now',\s*(\$\d+)\)/gi, `to_char((now() at time zone 'utc') + ($1)::interval, 'YYYY-MM-DD HH24:MI:SS')`)
    .replace(/datetime\('now'\)/gi, NOW_TEXT)
    .replace(/\bINTEGER PRIMARY KEY\b/gi, "SERIAL PRIMARY KEY")
    .replace(/\bREAL\b/g, "DOUBLE PRECISION")
    .replace(/\bNOT LIKE\b/g, "NOT ILIKE")
    .replace(/(?<!NOT )\bLIKE\b/g, "ILIKE");
  if (/^\s*INSERT OR IGNORE INTO/i.test(out)) {
    out = out.replace(/INSERT OR IGNORE INTO/i, "INSERT INTO") + " ON CONFLICT DO NOTHING";
  }
  return out;
}

// ---------------------------------------------------------------- Postgres engine
function makePg() {
  const { Pool, types } = require("pg");
  types.setTypeParser(20, (v) => parseInt(v, 10));   // bigint (COUNT) → number
  types.setTypeParser(1700, (v) => parseFloat(v));   // numeric (SUM)  → number
  const url = process.env.DATABASE_URL;
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const pool = new Pool({
    connectionString: url,
    ssl: local || process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX || 5),
  });

  async function query(sql, params) {
    const client = txStore.getStore();
    return (client || pool).query(sql, params);
  }

  function prepare(sql) {
    const text = toPg(sql);
    return {
      async get(...params) { return (await query(text, params)).rows[0]; },
      async all(...params) { return (await query(text, params)).rows; },
      async run(...params) {
        let q = text;
        const m = q.match(/^\s*INSERT\s+INTO\s+(\w+)/i);
        const wantId = m && !NO_ID_TABLES.has(m[1].toLowerCase()) && !/\bRETURNING\b/i.test(q);
        if (wantId) q += " RETURNING id";
        const r = await query(q, params);
        return { lastInsertRowid: wantId && r.rows[0] ? r.rows[0].id : undefined, changes: r.rowCount };
      },
    };
  }

  return {
    engine: "postgres",
    prepare,
    async exec(script) { await query(toPg(script)); },
    transaction(fn) {
      return async (...args) => {
        if (txStore.getStore()) return fn(...args); // already inside a transaction
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await txStore.run(client, () => fn(...args));
          await client.query("COMMIT");
          return result;
        } catch (e) {
          await client.query("ROLLBACK").catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      };
    },
    close: () => pool.end(),
  };
}

// ---------------------------------------------------------------- SQLite engine
function makeSqlite() {
  const Database = require("better-sqlite3");
  const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const sqlite = new Database(path.join(DATA_DIR, "hms.sqlite"));
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");

  // One connection: while a transaction is open, other work waits for it to finish.
  let lock = Promise.resolve();
  let owner = null;
  const waitTurn = async () => {
    const mine = txStore.getStore();
    while (owner && owner !== mine) await lock;
  };

  function prepare(sql) {
    const stmt = () => sqlite.prepare(sql);
    return {
      async get(...p) { await waitTurn(); return stmt().get(...p); },
      async all(...p) { await waitTurn(); return stmt().all(...p); },
      async run(...p) {
        await waitTurn();
        const r = stmt().run(...p);
        return { lastInsertRowid: Number(r.lastInsertRowid), changes: r.changes };
      },
    };
  }

  return {
    engine: "sqlite",
    prepare,
    async exec(script) { await waitTurn(); sqlite.exec(script); },
    transaction(fn) {
      return async (...args) => {
        if (txStore.getStore()) return fn(...args);
        await waitTurn();
        const token = {};
        let release;
        lock = new Promise((r) => (release = r));
        owner = token;
        try {
          sqlite.exec("BEGIN");
          const result = await txStore.run(token, () => fn(...args));
          sqlite.exec("COMMIT");
          return result;
        } catch (e) {
          try { sqlite.exec("ROLLBACK"); } catch {}
          throw e;
        } finally {
          owner = null;
          release();
        }
      };
    },
    close: () => sqlite.close(),
  };
}

const db = USE_PG ? makePg() : makeSqlite();
db.isPostgres = USE_PG;
module.exports = { db, toPg, describeDatabaseUrl };
