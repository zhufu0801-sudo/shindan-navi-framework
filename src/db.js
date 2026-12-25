'use strict';
const fs = require('fs'), path = require('path');
const { DatabaseSync } = require('node:sqlite');

const MIGRATIONS = [`
CREATE TABLE users(id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','service','support')), pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL);
CREATE TABLE rulesets(version INTEGER PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('draft','published','archived')), body TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', author TEXT NOT NULL, updated_at TEXT NOT NULL, published_at TEXT, rev INTEGER NOT NULL DEFAULT 1);
CREATE UNIQUE INDEX one_published ON rulesets(status) WHERE status='published';
CREATE UNIQUE INDEX one_draft ON rulesets(status) WHERE status='draft';
CREATE TABLE cases(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, serial TEXT NOT NULL, customer TEXT NOT NULL DEFAULT '', source TEXT NOT NULL CHECK(source IN ('staff','customer')), contact TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
 input TEXT NOT NULL, rule_version INTEGER NOT NULL REFERENCES rulesets(version), result TEXT NOT NULL, level INTEGER NOT NULL, top_cause TEXT, danger INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','working','visit','closed')), assignee INTEGER REFERENCES users(id), visit_date TEXT, actual_cause TEXT, resolution TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT, rev INTEGER NOT NULL DEFAULT 1);
CREATE INDEX cases_serial ON cases(serial); CREATE INDEX cases_status ON cases(status);
CREATE TABLE case_events(id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), at TEXT NOT NULL, who TEXT NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX events_case ON case_events(case_id);
CREATE TABLE outbox(external_id TEXT PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','rejected','cancelled')), error TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0, remote_id TEXT, at TEXT NOT NULL, who TEXT NOT NULL);
CREATE TABLE machine_links(serial TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE docs(id INTEGER PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('manual','repair','note')), body TEXT NOT NULL, author TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE chunks(id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE, heading TEXT NOT NULL, body TEXT NOT NULL);
CREATE VIRTUAL TABLE chunks_fts USING fts5(heading, body, content='chunks', content_rowid='id', tokenize='trigram');
CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN INSERT INTO chunks_fts(rowid,heading,body) VALUES(new.id,new.heading,new.body); END;
CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN INSERT INTO chunks_fts(chunks_fts,rowid,heading,body) VALUES('delete',old.id,old.heading,old.body); END;
CREATE TABLE ai_calls(id INTEGER PRIMARY KEY, at TEXT NOT NULL, who TEXT NOT NULL, case_id INTEGER, model TEXT NOT NULL, sent TEXT NOT NULL, masked INTEGER NOT NULL, status TEXT NOT NULL, received TEXT NOT NULL DEFAULT '', tokens_in INTEGER, tokens_out INTEGER);
CREATE TABLE audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE TABLE cache(key TEXT PRIMARY KEY, body TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`];

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;');
  const have = raw.prepare('PRAGMA user_version').get().user_version;
  if (have > MIGRATIONS.length) throw new Error('データベースの版が、このプログラムより新しいため開けません。');
  for (let i = have; i < MIGRATIONS.length; i++) raw.exec(`BEGIN; ${MIGRATIONS[i]} PRAGMA user_version=${i + 1}; COMMIT;`);
  let depth = 0;
  return {
    raw,
    all: (q, ...p) => raw.prepare(q).all(...p).map(r => ({ ...r })),
    get: (q, ...p) => { const r = raw.prepare(q).get(...p); return r && { ...r }; },
    run: (q, ...p) => raw.prepare(q).run(...p),
    tx(f) {
      if (depth) return f();
      raw.exec('BEGIN IMMEDIATE'); depth++;
      try { const r = f(); raw.exec('COMMIT'); return r; } catch (e) { raw.exec('ROLLBACK'); throw e; } finally { depth--; }
    },
    backup(dir, stamp, keep = 14) {
      fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, `shindan-${stamp}.db`);
      fs.rmSync(f, { force: true }); raw.prepare('VACUUM INTO ?').run(f);
      const old = fs.readdirSync(dir).filter(x => /^shindan-[\d-]+\.db$/.test(x)).sort().slice(0, -keep);
      for (const x of old) fs.rmSync(path.join(dir, x));
      return f;
    },
    close: () => raw.close()
  };
}
module.exports = { open };
