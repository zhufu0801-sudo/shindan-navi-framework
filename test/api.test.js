'use strict';
const { upgrade: A, plain: B, unknown: C } = require('../seed/machine-data.json').cast;
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), { start } = require('./helper');
let t, admin, service, support; test.before(async () => { t = await start(); [admin, service, support] = await Promise.all(['admin', 'service', 'support'].map(t.as)); }); test.after(() => t.stop());
const input = (x = {}) => ({ mode: 'alarm', alarm: 'D201', symptoms: [], dangers: [], answers: { lensLook: 'dirty' }, text: '', ...x }), mk = async (x, serial = B) => (await support('POST', '/cases', { serial, input: input(x), contact: '架空 太郎', phone: '' })).b;
const get = async id => (await admin('GET', '/cases/' + id)).b;

test('ログインと権限', async () => {
  const no = t.client(); for (const p of ['/base', '/cases', '/admin', '/export.csv', '/docs', '/rules']) assert.equal((await no('GET', p)).s, 401, p);
  assert.equal((await support('GET', '/admin')).s, 403); assert.equal((await service('GET', '/admin')).s, 403); assert.equal((await support('POST', '/rules/draft', {})).s, 403); assert.equal((await service('POST', '/rules/publish', {})).s, 403); assert.equal((await support('POST', '/docs', { title: 'a', kind: 'note', body: 'b' })).s, 403);
  assert.equal((await support('POST', '/cases/1/parts', {})).s, 403); assert.equal((await service('DELETE', '/docs/1', {})).s, 403);
});
test('画面以外からの書き込みを断る', async () => assert.equal((await admin('POST', '/admin/backup', {}, {})).s, 403));
test('パスワードを5回まちがえると止まる', async () => { await admin('POST', '/admin/users', { name: '試験', login: 'lock', role: 'support', password: 'password-123' }); const c = t.client(); for (let i = 0; i < 5; i++) await c('POST', '/login', { login: 'lock', password: 'x' }); assert.equal((await c('POST', '/login', { login: 'lock', password: 'password-123' })).s, 429); });
test('停止した利用者はすぐ使えなくなり、最後の管理者は外せない', async () => {
  await admin('POST', '/admin/users', { name: '退職', login: 'gone', role: 'support', password: 'password-123' }); const c = t.client(); await c('POST', '/login', { login: 'gone', password: 'password-123' }); assert.equal((await c('GET', '/cases')).s, 200);
  const us = (await admin('GET', '/admin')).b.users, id = l => us.find(u => u.login === l).id; await admin('PATCH', '/admin/users/' + id('gone'), { active: false }); assert.equal((await c('GET', '/cases')).s, 401);
  assert.equal((await admin('PATCH', '/admin/users/' + id('admin'), { role: 'support' })).s, 409);
});
test('案件：受付から完了、再開まで', async () => {
  const { id, no } = await mk(); assert.match(no, /^C-\d{4}-\d{4}$/); let c = await get(id); assert.equal(c.level, 1);
  assert.equal((await support('PATCH', '/cases/' + id, { rev: c.rev, status: 'visit' })).s, 400); // 訪問日なし
  let r = await support('PATCH', '/cases/' + id, { rev: c.rev, status: 'visit', visit_date: '2027-02-01' }); assert.equal(r.b.status, 'visit');
  assert.equal((await service('PATCH', '/cases/' + id, { rev: c.rev, status: 'working' })).s, 409); // 古い画面からの上書き
  assert.equal((await support('POST', `/cases/${id}/close`, { rev: r.b.rev, actual_cause: 'ghost', resolution: 'x' })).s, 400); assert.equal((await support('POST', `/cases/${id}/close`, { rev: r.b.rev, actual_cause: 'lens', resolution: '' })).s, 400);
  r = await support('POST', `/cases/${id}/close`, { rev: r.b.rev, actual_cause: 'lens', resolution: '清掃' }); assert.equal(r.b.status, 'closed'); assert.equal((await support('PATCH', '/cases/' + id, { rev: r.b.rev, status: 'new' })).s, 409);
  r = await support('POST', `/cases/${id}/reopen`, { rev: r.b.rev, reason: '再発' }); assert.equal(r.b.status, 'working'); assert.equal(r.b.actual_cause, null);
});
test('同じ原因が続くと、担当者に回す', async () => { for (let i = 0; i < 2; i++) { const { id } = await mk({}, C); await support('POST', `/cases/${id}/close`, { rev: (await get(id)).rev, actual_cause: 'lens', resolution: '清掃' }); } const r = await support('POST', '/diagnose', { serial: C, input: input() }); assert.ok(r.b.result.level >= 2); assert.equal(r.b.result.recurrence.count, 2); });
test('説明文に危険な言葉があれば止め、完了には安全確認が要る', async () => { const { id } = await mk({ text: 'ヘッドから煙が出ている' }), c = await get(id); assert.equal(c.live.status, 'stop'); assert.equal(c.danger, 1); assert.equal((await support('POST', '/ai', { serial: B, input: input({ text: '煙が出ている' }) })).s, 409);
  const b = { rev: c.rev, actual_cause: 'other', resolution: '確認' }; assert.equal((await support('POST', `/cases/${id}/close`, b)).s, 400); assert.equal((await support('POST', `/cases/${id}/close`, { ...b, safe: true })).s, 200); });
test('お客様の画面に社内情報を出さない', async () => {
  const c = t.client(); assert.equal((await c('GET', '/public/bad-token')).s, 404); const data = await t.karte.data(), names = data.machines.map(m => m.customer);
  const b0 = await c('GET', `/public/demo-${B}`); for (const n of names) assert.ok(!b0.t.includes(n));
  for (const a of b0.b.alarms) { const r = await c('POST', `/public/demo-${B}/diagnose`, { input: input({ alarm: a.code, answers: {} }) }); assert.equal(r.s, 200); for (const w of ['score', 'siteA', 'siteB', 'candidates', 'evidence', 'reasons', 'leadDays', 'tools', ...names]) assert.ok(!r.t.includes(w), `${a.code} ${w}`); assert.equal(!!r.b.cause, r.b.level === 1); }
  const q = await c('POST', `/public/demo-${B}/inquiry`, { input: input(), contact: '架空', phone: '000-0000' }); assert.deepEqual(Object.keys(q.b), ['no']); assert.equal((await c('POST', `/public/demo-${B}/inquiry`, { input: input(), contact: '', phone: '' })).s, 400);
  await admin('DELETE', '/admin/links/' + B, {}); assert.equal((await c('GET', `/public/demo-${B}`)).s, 404);
});
test('対応表：下書き、点検、公開、前の版に戻す', async () => {
  const { id } = await mk(); let s = (await service('POST', '/rules/draft', {})).b, v1 = s.published; const top = async () => (await support('POST', '/diagnose', { serial: B, input: input({ answers: {} }) })).b.result.candidates[0].id; assert.equal(await top(), 'lens');
  const b = s.draft.body, other = Object.keys(b.alarms.find(a => a.code === 'D201').cand).find(k => k !== 'lens'); b.alarms.find(a => a.code === 'D201').cand = { [other]: 10 };
  const bad = structuredClone(b); bad.causes.lens.steps.push('インターロックを無効にする'); s = (await service('PUT', '/rules/draft', { rev: s.draft.rev, body: bad })).b; assert.ok(s.issues.some(i => i.type === 'error')); assert.equal((await admin('POST', '/rules/publish', { rev: s.draft.rev, note: 'x' })).s, 409);
  assert.equal((await service('PUT', '/rules/draft', { rev: 0, body: b })).s, 409); s = (await service('PUT', '/rules/draft', { rev: s.draft.rev, body: b })).b; assert.equal(await top(), 'lens'); // 公開前は変わらない
  assert.ok((await service('GET', '/rules/impact')).b.changed.length); s = (await admin('POST', '/rules/publish', { rev: s.draft.rev, note: '点数' })).b; assert.equal(await top(), other); assert.equal((await get(id)).rule_version, v1); // 前の案件は当時の版のまま
  s = (await admin('POST', '/rules/draft', { from: v1 })).b; await admin('POST', '/rules/publish', { rev: s.draft.rev, note: '戻す' }); assert.equal(await top(), 'lens');
});
test('CSVは表計算の式として動かない', async () => { const { id } = await mk(); await support('POST', `/cases/${id}/close`, { rev: (await get(id)).rev, actual_cause: 'lens', resolution: '=HYPERLINK("http://x")' }); const r = await support('GET', '/export.csv'); assert.ok(r.t.includes(`"'=HYPERLINK(""http://x"")"`)); });
test('集計の数が合う', async () => { const s = (await support('GET', '/stats')).b, n = (await support('GET', '/cases')).b.cases.length; assert.equal(s.total, n); assert.equal(s.byMachine.reduce((a, x) => a + x.n, 0), n); assert.equal((await support('GET', '/stats?from=2000-01-01&to=2000-01-02')).b.total, 0); });
test('バックアップから開ける', async () => { const { file } = (await admin('POST', '/admin/backup', {})).b, { DatabaseSync } = require('node:sqlite'), d = new DatabaseSync(path.join(t.dir, 'b', file)); assert.equal(d.prepare('SELECT count(*) n FROM cases').get().n, t.db.get('SELECT count(*) n FROM cases').n); d.close(); });
test('最初の設定は一度だけ、設定コードが要る', async () => { const x = await start({ demo: false }), c = x.client(); try { assert.equal((await c('GET', '/me')).b.setup, true); const b = { code: 'no', name: '管理', login: 'boss', password: 'password-123' }; assert.equal((await c('POST', '/setup', b)).s, 403); assert.equal((await c('POST', '/setup', { ...b, code: 'code123' })).s, 200); assert.equal((await c('GET', '/admin')).s, 200); assert.equal((await c('POST', '/setup', { ...b, code: 'code123' })).s, 409); assert.equal((await c('GET', '/cases')).b.cases.length, 0); } finally { x.stop(); } });
test('公開フォルダの外は読めない', async () => { for (const p of ['/..%2fserver.js', '/../server.js', '/.env', '/%2e%2e/package.json']) assert.equal((await fetch(t.url + p)).status, 404, p); });
test('試用版だけ自動でログインし、本番では必ずパスワードが要る', async () => {
  const c = t.client(); assert.equal((await c('GET', '/me')).b.user.role, 'admin'); assert.equal((await c('GET', '/admin')).s, 200); await c('POST', '/logout', {}); assert.equal((await c('GET', '/me')).b.user, null); assert.equal((await c('GET', '/cases')).s, 401); assert.equal((await c('POST', '/login', { login: 'support', password: 'demo-pass-2027' })).b.user.role, 'support');
  const x = await start({ demo: false }); try { const a = x.client(); await a('POST', '/setup', { code: 'code123', name: '管理', login: 'boss', password: 'password-123' }); const b = x.client(); assert.ok(!(await b('GET', '/me')).b.user); assert.equal((await b('GET', '/cases')).s, 401); } finally { x.stop(); }
});
test('バックアップの一覧とダウンロード', async () => {
  const { file } = (await admin('POST', '/admin/backup', {})).b, list = (await admin('GET', '/admin')).b.backups;
  assert.ok(list.some(x => x.file === file && x.size > 0));
  assert.equal((await service('GET', '/admin/backup/' + file)).s, 403);
  for (const bad of ['..%2Ft.db', 'shindan-9999.db', 'x.db']) assert.equal((await admin('GET', '/admin/backup/' + bad)).s, 404);
});
test('関係の薄い資料は検索に出さない', () => {
  const r = t.docs.search('保護レンズがすぐ汚れる'); assert.ok(r.length); assert.ok(!('score' in r[0]));
  assert.ok(!r.some(x => x.title.includes('ファイルが届かない')), r.map(x => x.title).join());
  assert.deepEqual(t.docs.search('ZZZZQQQQ'), []);
});
