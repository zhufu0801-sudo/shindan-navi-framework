'use strict';
// 社内の画面とお客様の画面で共通に使う部品
const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LEVELS = { 1: 'お客様で対応', 2: 'リモート対応', 3: '訪問対応' };
async function api(method, path, body) {
  let r; try { r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'shindan' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw Object.assign(new Error('サーバーに接続できません。通信を確認してください。'), { status: 0 }); }
  const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || `エラー（${r.status}）`), { status: r.status }); return d;
}
const levels = n => `<div class="levels">${[1, 2, 3].map(i => `<div class="${i === n ? `on l${i}` : ''}" ${i === n ? 'aria-current="true"' : ''}><b><i>${i}</i></b><span>${LEVELS[i]}</span></div>`).join('')}</div>`;
const stopBox = (danger, customer) => `<div class="stop"><p class="cause">診断を止めました</p><p>${esc(danger.map(d => d.label).join('、'))}</p><ol><li>機械に近づかず、周りの人にも知らせる</li><li>安全に手が届く場合だけ、非常停止ボタンを押す</li><li>火が出ている、けが人がいる場合は 119 に連絡する</li><li>担当者が安全を確認するまで、運転を再開しない</li></ol><p>${customer ? '原因や作業手順は表示しません。すぐに電話で担当者にご連絡ください。' : 'この状態では、原因の候補も作業手順も表示しません。お客様に電話で安全を確認してください。'}</p></div>`;
const chips = (q, id, options, val) => `<div class="q" role="group" aria-label="${esc(q)}"><p>${esc(q)}</p><div class="chips">${options.map(o => `<button type="button" data-check="${esc(id)}" data-opt="${esc(o.id)}" aria-pressed="${val === o.id}">${esc(o.label)}</button>`).join('')}</div></div>`;
const ZONES = { head: '切断ヘッド', axis: 'X軸', door: '扉', pc: '制御PC', laser: '発振器', chiller: 'チラー', gas: 'ガス', dust: '集塵機', net: '社内LAN' };
const picture = (zone, m) => `<div class="pic">${machineBox({ zone, net: true, key: m?.id, model: m?.model, kw: m?.power, opt: m?.options, label: `加工機の模式図（実機の形とは異なります）${ZONES[zone] ? `。${ZONES[zone]}を示しています` : ''}` })}</div>`;
const badge = n => `<span class="lv l${n}"><b>${n}</b>${LEVELS[n]}</span>`;
theme(themeNow());
$('mark').innerHTML = icon('pulse');
