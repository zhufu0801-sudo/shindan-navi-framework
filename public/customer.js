'use strict';
{
const T = location.pathname.split('/').pop(), I = { mode: 'alarm', alarm: '', symptoms: [], answers: {}, dangers: [], text: '' }; let B, seq = 0, sent = null;
const phone = () => B.phone ? `<p class="pn">${esc(B.phone)}</p>` : '<p>お手元の連絡先に電話してください。</p>';
function frame() {
  $('notice').classList.toggle('plain', !B.demo); $('notice').textContent = B.demo ? '見本データです。アラーム、手順、型番はすべて架空です。実機の操作には使わないでください。' : `号機 ${B.serial}（${B.model} ${B.power}）専用の画面です。`;
  $('main').innerHTML = `<div class="work"><div class="input"><p class="f">号機</p><p class="pn">${esc(B.serial)}</p><p class="sub">${esc(B.model)} ${esc(B.power)}</p>
  <fieldset class="danger"><legend>はじめに、危険な状態ではないですか</legend>${B.dangers.map(d => `<label><input type="checkbox" value="${d.id}">${esc(d.label)}</label>`).join('')}</fieldset>
  <div class="seg"><button data-mode="alarm">アラームがある</button><button data-mode="symptom">現象だけ</button></div>
  <div id="a"><label class="f" for="alarm">画面に出ているアラーム番号</label><select id="alarm"><option value="">選んでください</option>${B.alarms.map(a => `<option value="${esc(a.code)}">${esc(a.code)}　${esc(a.title)}</option>`).join('')}</select></div>
  <div id="s"><p class="f">当てはまる現象（複数可）</p><div class="chips">${B.symptoms.map(x => `<button data-sym="${esc(x.id)}">${esc(x.label)}</button>`).join('')}</div></div>
  <div id="checks"></div><div class="q"><label class="f" for="text">そのほか、気づいたこと</label><textarea id="text" rows="3" maxlength="1000"></textarea></div></div><div class="out"><div class="group" id="out" aria-live="polite"></div></div></div>`;
  paint(); run();
}
function paint() { document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === I.mode)); document.querySelectorAll('[data-sym]').forEach(b => b.setAttribute('aria-pressed', I.symptoms.includes(b.dataset.sym))); $('a').hidden = I.mode !== 'alarm'; $('s').hidden = I.mode !== 'symptom'; }
async function run() {
  const n = ++seq; let r; try { r = await api('POST', `/public/${T}/diagnose`, { input: I }); } catch (e) { if (n === seq) $('out').innerHTML = `<div><p class="err">${esc(e.message)}</p>${phone()}</div>`; return; }
  if (n !== seq) return; const keep = ['nm', 'tel'].map(i => $(i)?.value || ''), focus = document.activeElement?.dataset; const fk = focus?.check && [focus.check, focus.opt];
  $('checks').innerHTML = r.checks.map(c => chips(c.q, c.id, c.options, r.input.answers[c.id])).join(''); if (fk) document.querySelector(`[data-check="${fk[0]}"][data-opt="${fk[1]}"]`)?.focus();
  const c = r.cause; let h;
  if (r.status === 'stop') h = stopBox(r.danger, true) + `<div><h3>電話</h3>${phone()}</div>`;
  else if (r.status === 'empty') h = `<div class="main">${picture('', B)}<div class="body"><p class="cause">アラームか現象を選んでください</p><p>お客様で直せる内容なら、手順を表示します。当てはまるものがなければ、下から連絡できます。</p></div></div>`;
  else h = `<div class="main">${picture(c?.zone, B)}${levels(r.level)}<div class="body">${c ? `<p class="cause">考えられる原因：${esc(c.name)}</p><p>${esc(c.why)}作業は約${c.min}分です。</p><h3>確認の手順</h3><ol class="steps">${c.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol><p class="ref">${esc(c.ref)}</p>${r.parts.map(p => `<p>交換する場合の型番：<b>${esc(p.pn)}</b>（${esc(p.name)}）</p>`).join('')}<p>直らないときや、不安なときは、作業をやめて下からご連絡ください。</p>` : `<p class="cause">${r.level === 3 ? '担当者の訪問が必要な可能性があります' : '担当者がリモートで確認します'}</p><p>お客様での作業は必要ありません。カバーを開けず、下からご連絡ください。</p>`}</div></div>`;
  $('out').innerHTML = h + (sent ? `<div><h3>受け付けました</h3><p>受付番号</p><p class="pn">${esc(sent)}</p><p>担当者からご連絡します。${r.status === 'stop' ? '<b>危険な状態のときは、返事を待たずに電話してください。</b>' : ''}</p><button data-again>別の件を連絡する</button></div>` : `<div><h3>担当者に連絡する</h3><p>選んだ内容と号機番号が、担当者に届きます。</p><form id="f" class="row"><label>お名前<input id="nm" maxlength="80" required autocomplete="name"></label><label>電話番号<input id="tel" type="tel" maxlength="30" required autocomplete="tel"></label><button class="go">送信する</button></form><p id="msg" class="err" role="alert"></p></div>`);
  if (!sent) { $('nm').value = keep[0]; $('tel').value = keep[1]; }
}
document.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.mode) { if (d.mode !== I.mode) { I.mode = d.mode; I.answers = {}; paint(); run(); } } else if (d.sym) { I.symptoms = I.symptoms.includes(d.sym) ? I.symptoms.filter(x => x !== d.sym) : [...I.symptoms, d.sym]; paint(); run(); }
  else if (d.check) { if (I.answers[d.check] === d.opt) delete I.answers[d.check]; else I.answers[d.check] = d.opt; run(); } else if ('again' in d) { sent = null; run(); } });
document.addEventListener('change', e => { if (e.target.id === 'alarm') { I.alarm = e.target.value; I.answers = {}; run(); } else if (e.target.type === 'checkbox') { I.dangers = [...document.querySelectorAll('.danger input:checked')].map(x => x.value); run(); } });
let tm; document.addEventListener('input', e => { if (e.target.id === 'text') { I.text = e.target.value; clearTimeout(tm); tm = setTimeout(run, 500); } });
document.addEventListener('submit', async e => { e.preventDefault(); const b = e.target.querySelector('button'); b.disabled = true; try { const r = await api('POST', `/public/${T}/inquiry`, { input: I, contact: $('nm').value, phone: $('tel').value }); sent = r.no; await run(); } catch (x) { $('msg').textContent = x.message; b.disabled = false; } });
api('GET', `/public/${T}`).then(b => { B = b; frame(); }).catch(e => { $('main').innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p></div>`; });
}
