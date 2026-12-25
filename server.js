'use strict';
const path = require('path'), crypto = require('crypto'), fs = require('fs');
process.removeAllListeners('warning'); process.on('warning', w => { if (w.name !== 'ExperimentalWarning') console.warn(w); });
const envFile = path.join(__dirname, '.env'); if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const { open } = require('./src/db'), RB = require('./src/rulebook'), AI = require('./src/ai');
const env = process.env, demo = process.argv.includes('--demo');
// 見本を作り直したら（asOf が変わったら）新しいファイルで始め、前の分は残す
const demoName = demo && 'demo-' + require('./seed/machine-data.json').asOf;
const HOST = env.HOST || '127.0.0.1', PORT = +(env.PORT || 8702);
const DATA = env.DATA_DIR || path.join(__dirname, 'data'), file = path.join(DATA, demo ? demoName + '.db' : 'shindan.db');
const local = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
if (demo && !local) { console.error('見本データの起動（--demo）は、このPCの中だけで使えます。HOST の指定を外してください。'); process.exit(1); }

// 復元：今のデータは名前を変えて残し、バックアップを置く
const ri = process.argv.indexOf('--restore');
if (ri > 0) {
  const from = path.resolve(process.argv[ri + 1] || ''), stamp = Date.now();
  if (!process.argv[ri + 1] || !fs.existsSync(from)) { console.error('復元するファイルを指定してください。例: node server.js --restore data/backup/shindan-2027-01-20.db'); process.exit(1); }
  const { DatabaseSync } = require('node:sqlite'); let ok = false;
  try { const d = new DatabaseSync(from, { readOnly: true }); ok = d.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' && !!d.prepare("SELECT 1 FROM sqlite_master WHERE name='cases'").get(); d.close(); } catch { /* 壊れたファイル */ }
  if (!ok) { console.error('このファイルは故障診断ナビのバックアップではないか、壊れています。'); process.exit(1); }
  fs.mkdirSync(DATA, { recursive: true });
  for (const x of ['', '-wal', '-shm']) if (fs.existsSync(file + x)) fs.renameSync(file + x, `${file}.old-${stamp}${x}`);
  fs.copyFileSync(from, file); console.log(`復元しました。元のデータは ${path.basename(file)}.old-${stamp} に残してあります。`); process.exit(0);
}
const db = open(file), now = () => new Date().toISOString(), backupDir = path.join(DATA, demo ? demoName + '-backup' : 'backup');
if (process.argv.includes('--backup')) { console.log('保存しました:', db.backup(backupDir, now().replace(/[:T]/g, '-').slice(0, 19))); process.exit(0); }
const auth = require('./src/auth')(db), docs = require('./src/docs')(db);
// gk_demo_local_only は号機カルテの試用版だけが受け付けるトークン。正式版には存在しない
const karte = require('./src/karte')(db, { url: (env.KARTE_URL || 'http://127.0.0.1:8701').replace(/\/$/, ''), token: env.KARTE_API_TOKEN || (demo ? 'gk_demo_local_only' : ''), now });
const ai = AI.fromEnv(env);
const setupCode = crypto.randomBytes(5).toString('hex');
const app = require('./src/app')({ db, karte, auth, docs, config: { now, demo, setupCode, backupDir, aiModel: ai.model, aiSend: ai.send, aiDailyLimit: +(env.AI_DAILY_LIMIT || 50), secureCookie: env.COOKIE_SECURE === '1', trustProxy: env.TRUST_PROXY === '1', supportPhone: env.SUPPORT_PHONE || '', karteLink: env.KARTE_LINK || 'http://localhost:8701', zhizhuLink: env.ZHIZHU_URL || (demo ? 'http://127.0.0.1:4321/plugins/machinery/index.html' : '') } });

require('./seed/init')({ db, app, karte, docs, auth, now, demo });
app.server.listen(PORT, HOST, () => {
  console.log(`\n故障診断ナビ  http://${local ? 'localhost' : HOST}:${PORT}\nデータの保存先  ${file}`);
  if (process.argv.includes('--open')) { const u = `http://localhost:${PORT}`, [c, a] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [u]]; require('child_process').spawn(c, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); }
  if (demo) console.log('見本データで起動しました（すべて架空）。開くと管理者として自動でログインします。\n  ほかの利用者で試すとき： admin ／ サービス service ／ 受付 support   パスワードはどれも demo-pass-2027');
  else if (!db.get('SELECT id FROM users LIMIT 1')) console.log(`\n最初に管理者を登録してください。設定コード: ${setupCode}`);
  console.log(`AI: ${ai.note}\n終了するには Ctrl+C を押します。\n`);
});
app.server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `ポート ${PORT} は使われています。PORT を変えて起動してください。` : e.message); process.exit(1); });

const daily = () => { try { const d = app.today(); if (db.get('SELECT value FROM meta WHERE key=?', 'backup')?.value !== d) { db.backup(backupDir, d); db.run('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'backup', d); } } catch (e) { console.error('バックアップに失敗しました:', e.message); } };
daily(); setInterval(daily, 36e5).unref();
setInterval(() => karte.flush().catch(e => console.error(e)), 6e4).unref();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { app.server.close(); app.server.closeAllConnections(); db.close(); process.exit(0); });
