'use strict';
const { upgrade: A, plain: B, unknown: C } = require('../seed/machine-data.json').cast;
const test = require('node:test'), assert = require('node:assert');
const { start } = require('./helper'), E = require('../src/engine'), S = require('../src/safety'), RB = require('../src/rulebook'), seed = require('../seed/rules');
const body = () => structuredClone({ causes: seed.causes, checks: seed.checks, alarms: seed.alarms, symptoms: seed.symptoms, approvedL1: seed.approvedL1, recurDays: 90, recurCount: 2 });
const R = RB.compile(body()), M = {}; let stock, codes;
test.before(async () => { const t = await start(); const d = await t.karte.data(true); for (const m of d.machines) M[m.id] = m; stock = d.stock; codes = d.positions.map(p => p.code); t.stop(); });
const combos = ids => ids.reduce((a, c) => a.flatMap(x => [x, ...R.checks[c].options.map(o => ({ ...x, [c]: o.id }))]), [{}]);
const all = () => [...R.alarms.map(a => ({ mode: 'alarm', alarm: a.code, checks: a.checks })), ...R.symptoms.map(s => ({ mode: 'symptom', symptoms: [s.id], checks: s.checks }))].flatMap(i => combos(i.checks).map(answers => ({ ...i, answers, dangers: [] })));

test('すべての回答の組み合わせと全号機で、診断が決まりを守る', () => {
  let n = 0;
  for (const m of Object.values(M)) for (const i of all()) {
    n++; const r = E.diagnose(i, R, m, '2027-01-18', []), v = E.customerView(r, RB.isSafeText);
    assert.ok([1, 2, 3].includes(r.level)); if (r.candidates[0]) assert.ok(r.level >= r.candidates[0].level);
    assert.equal(!!v.cause, v.level === 1); if (v.cause) assert.ok(R.approvedL1.includes(v.cause.id) && v.cause.steps.every(RB.isSafeText));
    for (const c of r.candidates) E.partsFor(c, m, stock);
  }
  assert.ok(n > 100, String(n));
});
test('危険があれば、原因も手順も出さない', () => { for (const d of S.dangers) { const r = E.diagnose({ mode: 'alarm', alarm: 'D201', dangers: [d.id], answers: {} }, R, M[A], '2027-01-18', []); assert.equal(r.status, 'stop'); assert.deepEqual(r.candidates, []); assert.ok(!('cause' in E.customerView(r))); } });
test('自由入力の危険な言葉を拾い、ふつうの言葉は拾わない', () => {
  for (const [t, id] of [['焦げ臭いにおいがする', 'burn'], ['チラーから水漏れ', 'leak'], ['触るとしびれる', 'shock'], ['扉を開けてもレーザーが出たまま', 'door'], ['指をやけどした', 'hurt']]) assert.ok(S.detect(t).includes(id), t);
  for (const t of ['切断面が荒れる', 'ファイルが届かない', 'レンズに曇りがある', '画面が固まる', '']) assert.deepEqual(S.detect(t), [], t);
});
test('在庫表にない型番でも止まらない', () => { const m = structuredClone(M[A]); for (const p of Object.values(m.parts)) p.pn = 'UNKNOWN'; for (const c of Object.values(R.causes)) for (const p of E.partsFor(c, m, stock)) assert.ok(p.unverified || p.enough === false); });
test('最初の対応表に誤りがない', () => assert.deepEqual(RB.validate(body(), codes).filter(i => i.type === 'error'), []));
test('点検が、参照切れと危ない手順を見つける', () => {
  const err = f => { const b = body(); f(b); return RB.validate(b, codes).filter(i => i.type === 'error').length; }, first = b => b.causes[b.approvedL1[0]];
  assert.ok(err(b => { b.alarms[0].cand = { ghost: 3 }; })); assert.ok(err(b => { b.alarms[0].checks = ['ghost']; })); assert.ok(err(b => { b.alarms[1].code = b.alarms[0].code; }));
  assert.ok(err(b => { first(b).steps.push('カバーを開けて端子を測定する'); })); assert.ok(err(b => { first(b).steps.push('インターロックを無効にする'); }));
  assert.ok(err(b => { const id = Object.keys(b.causes).find(k => b.causes[k].level === 3); b.causes[id].steps.push('安全装置を解除して運転する'); }));
  assert.ok(err(b => { b.approvedL1.push(Object.keys(b.causes).find(k => b.causes[k].level > 1)); })); assert.ok(err(b => { first(b).parts = ['NOPE']; })); assert.ok(RB.validate({}).some(i => i.type === 'error'));
});
