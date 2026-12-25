'use strict';
// 最初の起動で、対応表の第1版を入れる。--demo のときだけ見本の案件・利用者・資料も入れる。
const RB = require('../src/rulebook');
module.exports = ({ db, app, karte, docs, now, demo }) => {
  if (!db.get('SELECT version FROM rulesets LIMIT 1')) {
    const { causes, checks, alarms, symptoms, approvedL1 } = require('./rules'), body = { causes, checks, alarms, symptoms, approvedL1, recurDays: 90, recurCount: 2 };
    const bad = RB.validate(body).filter(i => i.type === 'error'); if (bad.length) throw new Error('最初の対応表に誤りがあります: ' + JSON.stringify(bad));
    db.run("INSERT INTO rulesets(version,status,body,note,author,updated_at,published_at) VALUES(1,'published',?,?,?,?,?)", JSON.stringify(body), '架空の見本。実際のアラーム一覧に置き換える', '初期データ', now(), now());
  }
  if (!demo || db.get('SELECT id FROM users LIMIT 1')) return;
  for (const [login, name, role] of [['admin', '管理 花子', 'admin'], ['service', '整備 太郎', 'service'], ['support', '受付 次郎', 'support']]) app.addUser({ login, name, role, password: 'demo-pass-2027' }, '見本データ');
  if (!db.get('SELECT key FROM cache')) karte.save(require('./installed-now.json'), require('./machine-data.json'), now());
  for (const d of require('./docs')) docs.save({ ...d, author: '見本データ', at: now() });
  // 過去の案件は「今日から何日前」で入れ、いつ試しても繰り返し判定が働くようにする
  const { R, version } = app.rules(), ago = (d, h = 0) => new Date(Date.now() - d * 864e5 + h * 36e5).toISOString(), jst = t => new Date(Date.parse(t) + 9 * 36e5).toISOString().slice(0, 19);
  const M = id => karte.cached().machines.find(m => m.id === id), { upgrade: A, plain: B, unknown: C, repeat: D } = require('./machine-data.json').cast; // 話に出す号機
  const past = [
    [83, C, { mode: 'alarm', alarm: 'D501', answers: { gas: 'low' } }, 'gasEmpty', 'ガスの残量不足。お客様側で交換して復旧。', 2],
    [61, B, { mode: 'alarm', alarm: 'D801', answers: { lamp: 'on', otherPc: 'yes' } }, 'share', '事務所のPC入れ替えでパスワードが変わっていた。接続情報を更新。', 5],
    [47, D, { mode: 'alarm', alarm: 'D201', answers: { lensLook: 'dirty' } }, 'lens', '保護レンズを清掃して復旧。', 1],
    [30, A, { mode: 'symptom', symptoms: ['rough'], answers: { material: 'no', nozzleLook: 'ok' } }, 'nozzle', '見た目は正常だったが芯がずれていた。ノズル交換で復旧。', 26],
    [10, D, { mode: 'alarm', alarm: 'D201', answers: { lensLook: 'dirty' } }, 'lens', '保護レンズを清掃して復旧。前回から約1か月。', 3]
  ];
  for (const [d, serial, input, actual, text, hours] of past) {
    if (!M(serial)) continue; // 号機カルテ側の見本が違うとき
    const c = app.createCase({ input: app.cleanInput(input, R), m: M(serial), R, version, source: 'staff', contact: '', phone: '', who: '見本データ', assignee: 2 });
    db.run("UPDATE cases SET status='closed',actual_cause=?,resolution=?,created_at=?,updated_at=?,closed_at=? WHERE id=?", actual, text, ago(d), ago(d, hours), jst(ago(d, hours)), c.id);
    db.run('UPDATE case_events SET at=? WHERE case_id=?', ago(d), c.id); db.run("INSERT INTO case_events(case_id,at,who,type,body) VALUES(?,?,?,'close',?)", c.id, ago(d, hours), '見本データ', `完了：${text}`);
  }
  const open = (serial, input, source, contact, phone) => M(serial) && app.createCase({ input: app.cleanInput(input, R), m: M(serial), R, version, source, contact, phone, who: source === 'customer' ? 'お客様' : '見本データ' });
  open(D, { mode: 'alarm', alarm: 'D201', answers: { lensLook: 'dirty' }, text: '先月も同じアラームが出ました。' }, 'customer', '見本 一郎', '000-0000-0000');
  open(A, { mode: 'alarm', alarm: 'D201', answers: { lensLook: 'clean', lensChanged: 'yes', nozzleLook: 'ok' } }, 'staff', '見本 二郎', '');
  for (const m of karte.cached().machines) db.run('INSERT INTO machine_links VALUES(?,?,?)', m.id, `demo-${m.id}`, now());
};
