'use strict';
const S = require('./safety');
const ZONES = ['head', 'axis', 'door', 'pc', 'laser', 'chiller', 'gas', 'dust', 'net'];
const int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

// 対応表の点検。error があると公開できない
function validate(b, positions) {
  const out = [], err = (where, msg) => out.push({ type: 'error', where, msg }), warn = (where, msg) => out.push({ type: 'warn', where, msg });
  const obj = v => v && typeof v === 'object' && !Array.isArray(v);
  if (!obj(b) || !obj(b.causes) || !obj(b.checks) || !Array.isArray(b.alarms) || !Array.isArray(b.symptoms) || !Array.isArray(b.approvedL1)) return [{ type: 'error', where: '全体', msg: '対応表の形が正しくありません' }];
  const idOk = k => /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(k) && !['constructor', 'prototype'].includes(k);
  const has = (o, k) => Object.hasOwn(o, k);
  const approved = new Set(b.approvedL1), used = new Set(), usedChecks = new Set();

  for (const [id, c] of Object.entries(b.causes)) {
    const w = `原因「${c?.name || id}」`;
    if (!idOk(id) || !obj(c)) { err(w, '形が正しくありません'); continue; }
    if (!text(c.name, 80)) err(w, '名前がありません');
    if (!text(c.why, 400)) err(w, '説明がありません');
    if (!int(c.level, 1, 3)) err(w, '対応レベルは1〜3です');
    if (!int(c.min, 1, 2000)) err(w, '作業時間（分）を入れてください');
    if (!ZONES.includes(c.zone)) err(w, '場所の指定が正しくありません');
    if (!Array.isArray(c.steps) || !c.steps.length || !c.steps.every(s => text(s, 300))) { err(w, '手順がありません'); continue; }
    if (!Array.isArray(c.parts) || (c.tools && !Array.isArray(c.tools))) { err(w, '部品か工具の形が正しくありません'); continue; }
    if (positions) for (const p of c.parts) if (!positions.includes(p)) err(w, `部位コード ${p} は号機カルテにありません`);
    if (!text(c.ref, 200)) warn(w, '根拠（説明書や手順書）が書かれていません');
    const all = [c.name, c.why, ...c.steps, ...(c.tools || [])].map(String);
    if (all.some(s => S.NG_ANY.test(s))) err(w, '安全装置を働かなくする内容は登録できません');
    if (approved.has(id) && all.some(s => S.NG_CUSTOMER.test(s))) err(w, `お客様向けの手順に使えない言葉があります（${all.map(s => s.match(S.NG_CUSTOMER)?.[0]).find(Boolean)}）`);
    if (c.level === 3 && c.steps.some(s => /測定|絶縁|導通|配線|テスター/.test(s)) && !c.steps.some(s => /主電源を遮断|施錠/.test(s))) warn(w, '電気の作業がありますが、主電源の遮断と施錠が手順にありません');
  }
  for (const id of approved) { if (!has(b.causes, id)) err('お客様に案内してよい項目', `${id} は原因にありません`); else if (b.causes[id].level !== 1) err(`原因「${b.causes[id].name}」`, 'レベル1以外は、お客様に案内できません'); }

  const cand = (o, w) => {
    if (!obj(o) || !Object.keys(o).length) return err(w, '原因の候補がありません');
    for (const [k, n] of Object.entries(o)) { used.add(k); if (!has(b.causes, k)) err(w, `原因 ${k} がありません`); if (!int(n, 1, 10)) err(w, '最初の点数は1〜10です'); }
  };
  const chk = (a, w) => { if (!Array.isArray(a)) return err(w, '確認項目の形が正しくありません'); if (a.length > 6) warn(w, '確認項目が多すぎます（6つまでが目安）'); for (const c of a) { usedChecks.add(c); if (!has(b.checks, c)) err(w, `確認項目 ${c} がありません`); } };
  const codes = new Set();
  for (const a of b.alarms) {
    const w = `アラーム「${a?.code}」`;
    if (!obj(a) || !/^[A-Za-z0-9-]{1,20}$/.test(a.code || '')) { err(w, '番号は英数字20文字までです'); continue; }
    if (codes.has(a.code)) err(w, '番号が重複しています'); codes.add(a.code);
    if (!text(a.title, 80)) err(w, '名前がありません'); if (a.min != null && !int(a.min, 1, 3)) err(w, '対応レベルの下限は1〜3です');
    cand(a.cand, w); chk(a.checks, w);
  }
  const ids = new Set();
  for (const s of b.symptoms) {
    const w = `現象「${s?.label}」`;
    if (!obj(s) || !idOk(s.id || '')) { err(w, '形が正しくありません'); continue; }
    if (ids.has(s.id)) err(w, '重複しています'); ids.add(s.id);
    if (!text(s.label, 80)) err(w, '名前がありません'); cand(s.cand, w); chk(s.checks, w);
    if (s.min != null && !int(s.min, 1, 3)) err(w, '対応レベルの下限は1〜3です');
  }
  for (const [id, c] of Object.entries(b.checks)) {
    const w = `確認項目「${c?.q || id}」`;
    if (!idOk(id) || !obj(c) || !text(c.q, 120)) { err(w, '質問がありません'); continue; }
    if (S.NG_ANY.test(c.q) || S.NG_CUSTOMER.test(c.q)) err(w, 'お客様にも表示する質問です。電気作業や安全装置に触れる内容は使えません');
    if (!Array.isArray(c.options) || c.options.length < 2) { err(w, '選択肢は2つ以上必要です'); continue; }
    const seen = new Set();
    for (const o of c.options) {
      if (!obj(o) || !idOk(o.id || '') || !text(o.label, 60) || seen.has(o.id)) { err(w, '選択肢の形が正しくありません'); continue; }
      seen.add(o.id);
      if (S.NG_ANY.test(o.label) || S.NG_CUSTOMER.test(o.label)) err(w, '選択肢に使えない言葉があります');
      if (!obj(o.add)) { err(w, '加点の形が正しくありません'); continue; }
      for (const [k, n] of Object.entries(o.add)) { if (!has(b.causes, k)) err(w, `原因 ${k} がありません`); if (!int(n, -10, 10)) err(w, '加点は−10〜10です'); }
      if (o.min != null && !int(o.min, 1, 3)) err(w, '対応レベルの下限は1〜3です');
    }
    if (!usedChecks.has(id)) warn(w, 'どのアラームや現象からも使われていません');
  }
  for (const id of Object.keys(b.causes)) if (!used.has(id)) warn(`原因「${b.causes[id].name}」`, 'どのアラームや現象からも使われていません');
  return out;
}
// 危険項目と繰り返し判定はここで足す。対応表に同名のものが入っていても使わない
const compile = body => ({ ...body, dangers: S.dangers, recurDays: int(body.recurDays, 1, 730) ? body.recurDays : 90, recurCount: int(body.recurCount, 2, 10) ? body.recurCount : 2 });
const isSafeText = s => !S.NG_CUSTOMER.test(s) && !S.NG_ANY.test(s);
module.exports = { validate, compile, isSafeText, ZONES };
