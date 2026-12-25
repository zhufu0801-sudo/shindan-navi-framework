'use strict';
{
let ME, B, V = {}, seq = 0; // V: 開いている画面の状態
const ST = { new: '受付', working: '対応中', visit: '訪問予定', closed: '完了' }, ROLE = { admin: '管理者', service: 'サービス担当', support: '受付担当' }, KIND = { manual: '説明書・手順書', repair: '修理記録', note: 'メモ' };
const canFix = () => ME.role !== 'support', isAdmin = () => ME.role === 'admin';
const dt = s => s ? new Date(s).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const opt = (v, t, cur) => `<option value="${esc(v)}" ${String(v) === String(cur ?? '') ? 'selected' : ''}>${esc(t)}</option>`;
let tt; const toast = (m, bad) => { const t = $('toast'); t.textContent = m; t.className = bad ? 'bad' : ''; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, bad ? 9000 : 3500); };
const fail = e => { if (e.status === 401 && ME) { ME = null; login(); } else toast(e.message, true); };
const table = (heads, rows, empty = 'まだありません。') => rows.length ? `<div class="tablebox"><table><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="${r.cls || ''}">${(r.c || r).map((x, i) => `<td data-l="${heads[i]}">${x ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<div class="panel"><p>${empty}</p></div>`;
const causes = cur => Object.entries(B.rules.causes).map(([id, c]) => opt(id, c.name, cur)).join('') + opt('other', 'その他', cur);
// 立体の図で部位を押したときの説明
window.machineInfo = c => { const p = V.r?.machine?.parts?.[c]; return /^\d\d$/.test(c) ? '' : p ? `<p>${p.pn ? `いま：<b>${esc(p.pn)}</b> ${esc(p.name)}` : '型番が未確認です'}</p>` : ''; };
window.APP = { get B() { return B; }, set B(v) { B = v; }, get ME() { return ME; }, toast, fail, table, opt, dt, canFix, isAdmin, reload: async () => { B = await api('GET', '/base'); notice(); } };

// ---- 入口 ----
async function boot() {
  const r = await api('GET', '/me'); ME = r.user; APP.demo = r.demo;
  if (!ME) return login(r.setup); await APP.reload(); $('main').className = ''; $('header').hidden = false;
  $('nav').innerHTML = [['cases', '案件', 'folder'], ['new', '新しい受付', 'plus'], ['rules', '対応表', 'table'], ['docs', '資料', 'book'], ['stats', '集計', 'chart'], ...(isAdmin() ? [['admin', '管理', 'gear']] : []), ['help', '使い方', 'help']].map(([k, t, i]) => `<a href="#${k}">${icon(i)}${t}</a>`).join('');
  $('who').innerHTML = `${icon('user')}<span>${esc(ME.name)}<small>${ROLE[ME.role]}</small></span>`; $('to-karte').href = B.karteLink; $('to-karte').innerHTML = `${icon('machine')}号機カルテ${icon('link').replace('ico', 'ico go2')}`; $('to-zhizhu').hidden = !B.zhizhuLink; $('to-zhizhu').href = B.zhizhuLink || '#'; $('to-zhizhu').innerHTML = `${icon('chart')}知筑${icon('link').replace('ico', 'ico go2')}`; route();
}
function notice() { const k = B.karte, a = []; if (APP.demo) a.push('見本データです。アラーム、手順、品番、在庫、お客様名はすべて架空です。'); if (!k.ok) a.push(`${k.error}。${k.at ? `${dt(k.at)} に読んだ部品と在庫を表示しています。` : '部品と在庫を表示できません。'}`); $('notice').textContent = a.join('　'); $('notice').hidden = !a.length; $('notice').classList.toggle('plain', !APP.demo); $('notice').classList.toggle('bad', !k.ok); }
function login(setup) {
  $('header').hidden = $('notice').hidden = true;
  $('main').className = 'gate'; $('main').innerHTML = `<div class="art">${machineBox({ plain: true })}</div><form id="login"><h1>故障診断ナビ</h1><p>加工機のトラブルを受け付け、原因と対応を記録します</p>${setup ? '<p>最初の管理者を登録します。設定コードは、起動した画面に表示されています。</p><label>設定コード<input id="l-code" required autocomplete="off"></label><label>名前<input id="l-name" required maxlength="40"></label>' : ''}<label>ログイン名<input id="l-id" required autocomplete="username" autocapitalize="off"></label><label>パスワード${setup ? '（10文字以上）' : ''}<input id="l-pw" type="password" required autocomplete="${setup ? 'new' : 'current'}-password"></label><button class="go">${setup ? '登録して始める' : 'ログイン'}</button><p class="err" id="l-err" role="alert"></p></form>`;
  $('login').onsubmit = async e => { e.preventDefault(); try { await api('POST', setup ? '/setup' : '/login', { code: $('l-code')?.value, name: $('l-name')?.value, login: $('l-id').value.trim(), password: $('l-pw').value }); await boot(); } catch (x) { $('l-err').textContent = x.message; } };
  $('l-code')?.focus() ?? $('l-id').focus();
}
async function route() {
  if (!ME) return; const [k, q] = location.hash.slice(1).split('?'), name = k || 'cases', user = document.querySelector('.user'), id = /^case-(\d+)$/.exec(name)?.[1]; user.open = false; V = { dirty: false }; $('dlg').close?.(); if ($('toast').className) $('toast').hidden = true;
  document.querySelectorAll('nav a').forEach(a => a.hash === '#' + (id ? 'cases' : name) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); scrollTo(0, 0);
  try { if (id) await caseView(+id); else await ({ cases: () => casesView(new URLSearchParams(q)), new: () => newView(new URLSearchParams(q)), rules: RULES_UI.view, docs: docsView, stats: statsView, admin: adminView, help: () => helpView($('main'), 'shindan', { sample: B.machines.some(m => m.id === HELP_EX) }) }[name] || casesView)(); } catch (e) { $('main').innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p></div>`; fail(e); }
}

// ---- 案件一覧 ----
async function casesView(q = new URLSearchParams()) {
  V.f = { status: q.get('status') || (q.get('machine') ? '' : 'open'), machine: q.get('machine') || '', assignee: '', level: '', q: '' };
  $('main').innerHTML = `<div class="head"><h2>案件</h2><a class="btn" href="/api/export.csv">CSVで書き出す</a><a class="btn go" href="#new">新しい受付</a></div><div class="tiles" id="tiles"></div><div class="panel row" id="filter"><label>状態<select id="f-status">${opt('open', '未完了', V.f.status)}${opt('', 'すべて', V.f.status)}${Object.entries(ST).map(([k, t]) => opt(k, t, V.f.status)).join('')}</select></label><label>号機<select id="f-machine">${opt('', 'すべて')}${B.machines.map(m => opt(m.id, m.id, V.f.machine)).join('')}</select></label><label>担当<select id="f-assignee">${opt('', 'すべて')}${opt('none', '未定')}${B.users.map(u => opt(u.id, u.name)).join('')}</select></label><label>レベル<select id="f-level">${opt('', 'すべて')}${[1, 2, 3].map(n => opt(n, `${n} ${LEVELS[n]}`)).join('')}</select></label><label>検索<input id="f-q" type="search" placeholder="番号、お客様、内容"></label></div><div id="list"></div>`;
  let t; $('filter').oninput = e => { V.f[e.target.id.slice(2)] = e.target.value; clearTimeout(t); t = setTimeout(() => loadList().catch(fail), e.target.id === 'f-q' ? 300 : 0); }; await Promise.all([loadList(), countCases()]);
}
// 状態ごとの件数。押すと、その状態だけに絞り込む
async function countCases() { const { cases } = await api('GET', '/cases'), n = k => cases.filter(c => c.status === k).length; V.count = Object.keys(ST).map(k => [k, ST[k], n(k)]); paintTiles(); }
function paintTiles() { if ($('tiles') && V.count) $('tiles').innerHTML = V.count.map(([k, t, n]) => `<button class="tile" data-status="${k}" aria-pressed="${V.f.status === k}">${t}<b>${n}<small>件</small></b></button>`).join(''); }
async function loadList() {
  const n = ++seq, { cases, today } = await api('GET', '/cases?' + new URLSearchParams(V.f)); if (n !== seq || !$('list')) return;
  paintTiles(); $('list').innerHTML = table(['案件', '号機', '内容', 'レベル', '状態', '担当', '受付'], cases.map(c => [`<a class="nowrap" href="#case-${c.id}">${esc(c.no)}</a>${c.source === 'customer' ? '<br><small>お客様から</small>' : ''}`, `<span class="nowrap">${esc(c.serial)}</span><br><small>${esc(c.customer)}</small>`, `${c.danger ? '<span class="tag red">危険</span> ' : ''}${esc(c.label)}<br><small>${c.actual ? `原因：${esc(c.actual)}${c.miss ? '（診断と違う）' : ''}` : esc(c.top || '候補なし')}</small>`, badge(c.level), `<span class="tag ${c.status === 'new' ? 'dark' : ''}">${ST[c.status]}</span>${c.visit_date && c.status !== 'closed' ? `<br><small class="${c.visit_date < today ? 'err' : ''}">訪問 ${esc(c.visit_date)}${c.visit_date < today ? '（過ぎています）' : ''}</small>` : ''}`, `<span class="nowrap">${esc(c.assignee_name || '未定')}</span>`, `<span class="nowrap">${dt(c.created_at)}</span>`]), '当てはまる案件はありません。');
}

// ---- 診断の入力（受付と案件で共通） ----
function inputHtml(i, machineSelect) {
  return `${machineSelect}<fieldset class="danger"><legend>はじめに、危険な状態ではないですか</legend>${B.dangers.map(d => `<label><input type="checkbox" data-danger value="${d.id}" ${i.dangers.includes(d.id) ? 'checked' : ''}>${esc(d.label)}</label>`).join('')}</fieldset>
  <div class="seg"><button type="button" data-mode="alarm">アラームがある</button><button type="button" data-mode="symptom">現象だけ</button></div>
  <div id="in-alarm"><label class="f" for="alarm">アラーム番号</label><select id="alarm">${opt('', '選んでください', i.alarm)}${B.rules.alarms.map(a => opt(a.code, `${a.code}　${a.title}`, i.alarm)).join('')}</select></div>
  <div id="in-symptom"><p class="f">当てはまる現象（複数可）</p><div class="chips">${B.rules.symptoms.map(s => `<button type="button" data-sym="${esc(s.id)}">${esc(s.label)}</button>`).join('')}</div></div>
  <div id="checks"></div><div class="q"><label class="f" for="text">状況の説明（お客様の言葉のまま）</label><textarea id="text" rows="3" maxlength="1000">${esc(i.text)}</textarea></div>`;
}
function paintInput() { const i = V.input; document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === i.mode)); document.querySelectorAll('[data-sym]').forEach(b => b.setAttribute('aria-pressed', i.symptoms.includes(b.dataset.sym))); $('in-alarm').hidden = i.mode !== 'alarm'; $('in-symptom').hidden = i.mode !== 'symptom'; }
async function run() {
  const n = ++seq; let r; try { r = await api('POST', '/diagnose', { serial: V.serial, input: V.input }); } catch (e) { return fail(e); } if (n !== seq || !$('checks')) return;
  V.r = r; showDiag();
}
function showDiag() {
  const a = document.activeElement?.dataset, fk = a?.check && [a.check, a.opt];
  $('checks').innerHTML = V.r.result.checks.map(c => chips(B.rules.checks[c].q, c, B.rules.checks[c].options, V.r.input.answers[c])).join('');
  if (fk) document.querySelector(`[data-check="${fk[0]}"][data-opt="${fk[1]}"]`)?.focus(); $('diag').innerHTML = resultHtml(V.r.result, V.r.machine); if ($('save-diag')) $('save-diag').hidden = !V.dirty; if (V.ai !== V.r) $('ai').innerHTML = aiBox();
}
function partHtml(p) {
  if (p.unverified) return `<div class="part"><div>${esc(p.position)}</div><div class="pn">型番が未確認</div><p class="warn">出荷時は ${esc(p.shippedPn)} ですが、${esc(p.since)} に別の品に替わっていると分かりました。推測で送らず、写真で確認します。</p></div>`;
  return `<div class="part"><div>${esc(p.name)}</div><div class="pn">${esc(p.pn)}</div>${p.changed ? `<p class="warn">出荷時は ${esc(p.shippedPn)} でした。${esc(p.since)} の交換で型番が変わっています。</p>` : ''}<div class="stock"><span>拠点A <b>${p.siteA}</b></span><span>拠点B <b>${p.siteB}</b></span><span>必要数 <b>${p.qty}</b></span></div>${p.enough ? '' : p.successor ? `<p>この型番は生産終了です。後継品 <b>${esc(p.successor.pn)}</b> は拠点A ${p.successor.siteA}、拠点B ${p.successor.siteB}。取り付けられるか設計に確認します。</p>` : `<p><b>使える在庫が足りません。</b>${p.leadDays ? `手配の目安は${p.leadDays}日です。` : ''}</p>`}</div>`;
}
function resultHtml(r, m) {
  if (r.status === 'stop') return stopBox(r.danger);
  if (r.status === 'empty') return `<div class="main">${picture('', m)}<div class="body"><p class="cause">アラームか現象を選んでください</p><p>当てはまるものがなければ、状況の説明だけで受け付けられます。</p></div></div>`;
  const c = r.candidates[0]; if (!c) return `<div class="main">${picture('', m)}${levels(2)}<div class="body"><p class="cause">対応表に当てはまる原因がありません</p><p>担当者が確認し、分かった原因を完了時に記録してください。</p></div></div>`;
  return `<div class="main">${picture(c.zone, m)}${levels(r.level)}<div class="body"><p class="cause">${esc(c.name)}</p><p>${esc(c.why)}</p><ul class="why" aria-label="対応レベルの理由">${r.reasons.map(x => `<li><b>レベル${x.level}</b><span>${esc(x.text)}</span></li>`).join('')}</ul></div></div>
  <div class="two"><div><h3>この号機に付いている部品</h3>${c.parts.map(partHtml).join('') || '<p>この原因では、交換する部品はありません。</p>'}<p class="ref"><a href="${esc(B.karteLink)}/#machine-${esc(m.id)}" target="_blank" rel="noopener">号機カルテで見る</a>　<a href="${esc(B.karteLink)}/#bom-${esc(m.id)}" target="_blank" rel="noopener">部品表で見る</a></p></div><div><h3>${r.level === 1 ? 'お客様への案内手順' : r.level === 2 ? '担当者の手順' : '訪問時の手順'}</h3>${r.level === 2 && c.level === 1 ? '<p>先に担当者が状況を確認し、問題がなければ次の手順を案内します。</p>' : ''}<ol class="steps">${c.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol><p class="ref">${esc(c.ref)}</p></div></div>
  <div><h3>原因の候補と、そう判断した理由</h3>${r.candidates.map((x, i) => `<details class="cand" ${i ? '' : 'open'}><summary><span>${esc(x.name)}</span><b>${x.score}点</b></summary><div class="bar"><i style="width:${Math.round(x.score / c.score * 100)}%"></i></div><ul>${x.evidence.map(e => `<li>${e.n > 0 ? '＋' : '−'}${Math.abs(e.n)}　${esc(e.text)}</li>`).join('')}</ul></details>`).join('')}${r.dropped.length ? `<p class="ref">候補から外れたもの：${r.dropped.map(x => esc(x.name)).join('、')}</p>` : ''}<p class="ref">点数は順番を決めるためのもので、確率ではありません。</p></div>`;
}
const aiBox = () => V.r?.result.status === 'stop' ? '' : `<div><h3>資料から探す</h3><p>${B.ai ? '説明書と修理記録から、AIが候補を最大3つ出します。お客様名、号機番号、電話番号は隠して送ります。' : '説明書と修理記録から、関係する部分を探します。'}</p><button id="ask-ai">${B.ai ? 'AIに候補を聞く' : '資料を探す'}</button><div id="ai-out"></div></div>`;
async function askAi(b) {
  b.disabled = true; $('ai-out').innerHTML = `<p class="msg">${B.ai ? 'AIが資料を読んでいます。1分ほどかかることがあります。' : '探しています。'}</p>`; const asked = V.r;
  try { const r = await api('POST', '/ai', { serial: V.serial, input: V.input, case_id: V.c?.id, contact: ($('contact') || $('c-contact'))?.value }); if (V.r !== asked || !$('ai-out')) return; V.ai = asked;
    $('ai-out').innerHTML = `${r.message ? `<p class="info">${esc(r.message)}</p>` : ''}${r.candidates.map(c => `<div class="hit"><b>${esc(c.name)}</b>　<span class="tag">レベル${c.level}${c.cause_id ? '' : '（対応表にない原因）'}</span><p>${esc(c.reason)}</p><p>最初に確かめること：${esc(c.check)}</p><blockquote>${esc(c.source.quote)}<br><small><a href="#docs?id=${c.source.doc}" target="_blank">${esc(c.source.title)}　${esc(c.source.heading)}</a></small></blockquote></div>`).join('')}${r.dropped ? `<p class="ref">出典を確かめられなかった候補 ${r.dropped}件は表示していません。</p>` : ''}${r.candidates.length ? '<p class="ref">AIの候補は参考です。対応レベルと手順は対応表で決めます。</p>' : ''}${r.sources.length ? `<details class="cand"><summary>見つかった資料 ${r.sources.length}件</summary>${r.sources.map(hitHtml).join('')}</details>` : ''}`; if (!r.candidates.length) $('ai-out').querySelector('details')?.setAttribute('open', '');
  } catch (e) { fail(e); if ($('ai-out')) $('ai-out').innerHTML = ''; } b.disabled = false;
}
const hitHtml = s => `<div class="hit"><a href="#docs?id=${s.doc_id}" target="_blank">${esc(s.title)}　${esc(s.heading)}</a><p>${esc(s.body)}</p></div>`;

// ---- 新しい受付 ----
async function newView(q = new URLSearchParams()) {
  if (!B.machines.length) { $('main').innerHTML = '<div class="panel"><h2>号機の情報がありません</h2><p>号機カルテを起動して、接続を確認してください。</p></div>'; return; }
  V.serial = B.machines.some(m => m.id === q.get('machine')) ? q.get('machine') : B.machines[0].id; V.input = { mode: 'alarm', alarm: '', symptoms: [], answers: {}, dangers: [], text: '' };
  $('main').innerHTML = `<div class="head"><h2>新しい受付</h2></div><div class="work"><div class="input">${inputHtml(V.input, `<label class="f" for="machine">号機</label><select id="machine">${B.machines.map(m => opt(m.id, `${m.id}　${m.customer}`, V.serial)).join('')}</select><p class="sub" id="m-info"></p>`)}<div class="q"><label class="f" for="contact">お客様のお名前</label><input id="contact" maxlength="80"></div><div class="q"><label class="f" for="phone">電話番号</label><input id="phone" type="tel" maxlength="30"></div><button class="go wide" id="create">案件として受け付ける</button></div><div class="out"><div id="diag" class="group"></div><div id="ai" class="group"></div></div></div>`;
  mInfo(); paintInput(); await run();
}
const mInfo = () => { const m = B.machines.find(x => x.id === V.serial); if ($('m-info')) $('m-info').textContent = `${m.model} ${m.power}、${m.shipped} 出荷、${m.area}`; };

// ---- 案件の詳細 ----
const PSTATE = { pending: '送信待ち', sent: '号機カルテに登録済み', rejected: '受け付けられませんでした', cancelled: '取り消し' };
async function caseView(id, got) {
  const c = got || await api('GET', '/cases/' + id), closed = c.status === 'closed'; V = { c, serial: c.serial, input: structuredClone(c.input), dirty: false, r: c.live && { result: c.live, input: c.input, machine: c.machine } }; B.karte = c.karte; notice();
  const checks = c.live?.checks || []; // 当時の対応表で表示する
  $('main').innerHTML = `<div class="head case"><h2>${esc(c.no)}</h2><span class="tag ${closed ? '' : 'dark'}">${ST[c.status]}</span>${c.danger ? '<span class="tag red">危険の申告あり</span>' : ''}<span>${esc(c.serial)}　${esc(c.customer)}</span></div>
  <div class="panel"><div class="row"><label>担当<select id="c-assignee" ${closed ? 'disabled' : ''}>${opt('', '未定', c.assignee)}${B.users.map(u => opt(u.id, u.name, c.assignee)).join('')}</select></label><label>訪問日<input type="date" id="c-visit" value="${esc(c.visit_date || '')}" ${closed ? 'disabled' : ''}></label><label>状態<select id="c-status" ${closed ? 'disabled' : ''}>${closed ? opt('closed', '完了') : ['new', 'working', 'visit'].map(k => opt(k, ST[k], c.status)).join('')}</select></label><label>お名前<input id="c-contact" value="${esc(c.contact)}" maxlength="80" ${closed ? 'disabled' : ''}></label><label>電話<input id="c-phone" value="${esc(c.phone)}" maxlength="30" ${closed ? 'disabled' : ''}></label>${closed ? '<button id="reopen">再開する</button>' : '<button class="go" id="c-save">保存</button>'}</div></div>
  <div class="work"><div><div class="input">${closed ? `<h3>受付の内容</h3><p><b>${esc(c.label)}</b></p>${c.input.dangers.length ? `<p class="err">${B.dangers.filter(d => c.input.dangers.includes(d.id)).map(d => esc(d.label)).join('、')}</p>` : ''}<ul>${Object.entries(c.input.answers).map(([k, o]) => `<li>${esc(c.checks[k]?.q)}：${esc(c.checks[k]?.options.find(x => x.id === o)?.label)}</li>`).join('')}</ul><p>${esc(c.input.text)}</p>` : inputHtml(V.input, '') + '<button class="go wide" id="save-diag" hidden>診断の変更を保存</button>'}</div>
    <div class="panel"><h3>経過</h3><form id="note" class="row"><label>メモを追加<textarea id="n-text" rows="2" maxlength="2000" required></textarea></label><button>追加</button></form><ul class="time" style="margin-top:12px">${c.events.map(e => `<li>${esc(e.body)}<small>${dt(e.at)}　${esc(e.who)}</small></li>`).join('')}</ul></div>
    ${c.related.length ? `<div class="panel"><h3>この号機のほかの案件</h3><ul class="time">${c.related.map(x => `<li><a href="#case-${x.id}">${esc(x.no)}</a>　${esc(x.label)}<small>${dt(x.created_at)}　${ST[x.status]}</small></li>`).join('')}</ul></div>` : ''}</div>
  <div class="out">${closed ? `<div><h3>結果</h3><p class="cause">${esc(c.actual_name)}</p><p>${esc(c.resolution)}</p><p class="ref">受付時の診断：${esc(c.result.candidates[0]?.name || '候補なし')}（対応表 第${c.rule_version}版）${c.top_cause !== c.actual_cause && !c.danger ? '　診断と違いました' : ''}</p></div>` : `<div id="diag" class="group"></div><div id="ai" class="group"></div>`}
    ${!closed && c.live?.level === 3 && c.live.status === 'ok' ? `<div><h3>訪問準備シート</h3><pre id="sheet">${esc(sheet(c))}</pre><button id="copy-sheet">コピー</button> <button id="print-sheet">印刷</button></div>` : ''}
    <div><h3>部品の交換</h3>${c.parts.map(p => `<div class="hit"><span class="tag ${p.state === 'rejected' ? 'red' : ''}">${PSTATE[p.state]}</span>　${esc(p.payload.date)}<p>${p.payload.changes.map(x => `${esc(c.machine?.parts[x.position]?.position || x.position)}：${esc(x.from || '未確認')} → ${esc(x.to)} ×${x.qty}`).join('\n')}</p>${p.error ? `<p class="err">${esc(p.error)}</p>` : ''}${canFix() && ['pending', 'rejected'].includes(p.state) ? `<button data-cancel="${esc(p.external_id)}">登録を取り消す</button>` : ''}</div>`).join('') || '<p>交換の登録はまだありません。</p>'}${!closed && canFix() && c.machine ? '<button id="add-part">交換を登録する</button>' : ''}</div>
    ${closed ? '' : `<div><h3>案件を完了する</h3><form id="close"><div class="row"><label>実際の原因<select id="x-cause" required>${opt('', '選んでください')}${causes('')}</select></label></div><label class="q" style="display:block">対応内容<textarea id="x-text" rows="3" maxlength="2000" required></textarea></label>${c.danger ? '<label class="check"><input type="checkbox" id="x-safe">現場の安全を確認しました</label>' : ''}<p class="ref">実際の原因は、同じ号機の次の診断と、対応表の見直しに使います。</p><button class="go">完了にする</button></form></div>`}</div></div>`;
  if (!closed) { paintInput(); if (V.r && c.rule_version === B.rules.version) showDiag(); else if (c.machine) await run(); else $('diag').innerHTML = '<div><p class="err">号機カルテにこの号機がないため、診断できません。</p></div>'; }
}
function sheet(c) {
  const r = c.live, m = c.machine, top = r.candidates[0], line = p => p.unverified ? `${p.position}：型番未確認（出発前に写真で確認）` : `${p.pn} ${p.name} ×${p.qty}（拠点A${p.siteA}・拠点B${p.siteB}）${p.enough ? '' : p.successor ? ` → 後継品 ${p.successor.pn}（拠点A${p.successor.siteA}・拠点B${p.successor.siteB}）要適合確認` : ` → 在庫不足${p.leadDays ? `、手配約${p.leadDays}日` : ''}`}`;
  const seen = new Set(top.parts.map(p => p.pos)), spare = r.candidates.slice(1).flatMap(x => x.parts).filter(p => !seen.has(p.pos) && seen.add(p.pos)), li = a => a.length ? a.map(x => `・${x}`).join('\n') : '・なし';
  return `訪問準備シート　${c.no}\n訪問日：${c.visit_date || '未定'}　担当：${c.assignee_name || '未定'}\n号機：${m.id}（${m.model} ${m.power}）\nお客様：${c.customer}・${m.area}　${c.contact} ${c.phone}\n内容：${c.label}\n最有力の原因：${top.name}\n作業時間の目安：約${top.min}分（移動・準備を除く）\n\n確認済みのこと\n${li(Object.entries(c.input.answers).map(([k, o]) => `${c.checks[k].q}：${c.checks[k].options.find(x => x.id === o).label}`))}\n\n持っていく部品\n${li(top.parts.map(line))}\n\n念のための部品\n${li(spare.map(line))}\n\n工具\n${li(top.tools || [])}\n\n作業手順（${top.ref}）\n${top.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\n安全確認\n・主電源の遮断と施錠、残留電圧の確認\n・作業後、安全装置が正常に働くことを確認して記録`;
}
function partDialog() {
  const c = V.c, m = c.machine, top = c.live?.candidates?.[0]?.parts?.map(p => p.pos) || []; const row = (pos = '') => `<div class="opt pr"><label>部位<select class="p-pos">${opt('', '選んでください')}${B.positions.filter(p => m.parts[p.code]).map(p => opt(p.code, `${p.name}（今は ${m.parts[p.code].pn || '未確認'}）`, pos)).join('')}</select></label><div class="row"><label>付けた型番<select class="p-to"></select></label><label>数量<input class="p-qty" type="number" min="1"></label></div></div>`;
  const fill = d => { const pos = d.querySelector('.p-pos').value, cat = B.positions.find(p => p.code === pos)?.category, cur = m.parts[pos]; d.querySelector('.p-to').innerHTML = Object.entries(B.stock).filter(([, s]) => s.category === cat).map(([pn, s]) => opt(pn, `${pn} ${s.name}（拠点A${s.siteA}・拠点B${s.siteB}）`, cur?.pn)).join(''); d.querySelector('.p-qty').value = cur?.qty || 1; d.querySelector('.p-qty').max = cur?.qty || 1; };
  $('dlg').innerHTML = `<form id="part-form"><h3>${esc(c.serial)} の部品交換を登録</h3><p>実際に付けた部品を登録します。号機カルテの履歴が変わり、${B.linked ? '使った部品は知筑への出庫待ちに入ります（知筑の在庫は、知筑で確認すると減ります）' : '在庫も減ります'}。</p><div id="p-rows">${row(top[0])}</div><button type="button" id="p-more">部品を足す</button><div class="row"><label>交換日<input id="p-date" type="date" required max="${B.today}" value="${B.today}"></label><label>出庫元<select id="p-site"><option value="">在庫から出していない</option><option value="SITE-A">拠点A</option><option value="SITE-B">拠点B</option></select></label></div><label>メモ<textarea id="p-note" maxlength="500"></textarea></label><div class="row" style="margin-top:16px"><button class="go">この内容で登録する</button><button type="button" data-close>やめる</button></div></form>`;
  const rows = $('p-rows'); fill(rows.firstElementChild); rows.onchange = e => { if (e.target.className === 'p-pos') fill(e.target.closest('.pr')); }; $('p-more').onclick = () => { rows.insertAdjacentHTML('beforeend', row()); fill(rows.lastElementChild); };
  $('part-form').onsubmit = async e => { e.preventDefault(); const b = e.submitter; b.disabled = true; try { const r = await api('POST', `/cases/${c.id}/parts`, { date: $('p-date').value, site: $('p-site').value || null, note: $('p-note').value, changes: [...rows.children].filter(d => d.querySelector('.p-pos').value).map(d => ({ position: d.querySelector('.p-pos').value, to: d.querySelector('.p-to').value, qty: +d.querySelector('.p-qty').value })) }); $('dlg').close(); await APP.reload(); await caseView(c.id, r); const last = r.parts.at(-1); toast(last.state === 'sent' ? '号機カルテに登録しました。' : last.state === 'rejected' ? `号機カルテが受け付けませんでした。${last.error}` : '控えました。号機カルテにつながりしだい送ります。', last.state === 'rejected'); } catch (x) { fail(x); b.disabled = false; } }; $('dlg').showModal();
}

// ---- 資料 ----
async function docsView() {
  const id = new URLSearchParams(location.hash.split('?')[1]).get('id'); if (id) { const d = await api('GET', '/docs/' + id); $('main').innerHTML = `<div class="head"><h2>${esc(d.title)}</h2><a href="#docs">資料の一覧</a></div><div class="panel"><p class="ref">${KIND[d.kind]}　${dt(d.updated_at)}　${esc(d.author)}</p><pre>${esc(d.body)}</pre>${canFix() ? '<button id="doc-edit">直す</button>' : ''}</div>`; if (canFix()) $('doc-edit').onclick = () => docDialog(d); return; }
  const { docs } = await api('GET', '/docs'); $('main').innerHTML = `<div class="head"><h2>資料</h2>${canFix() ? '<button class="go" id="doc-new">資料を登録する</button>' : ''}</div><form class="panel row" id="doc-q"><label>資料の中を探す<input id="dq" type="search" placeholder="例：切断面が荒れる"></label><button>探す</button></form><div id="hits"></div>${table(['題名', '種類', '更新', '登録した人', ''], docs.map(d => [`<a href="#docs?id=${d.id}">${esc(d.title)}</a>`, KIND[d.kind], dt(d.updated_at), esc(d.author), isAdmin() ? `<button data-deldoc="${d.id}">削除</button>` : '']))}`;
  if (canFix()) $('doc-new').onclick = () => docDialog(); $('doc-q').onsubmit = async e => { e.preventDefault(); try { const { hits } = $('dq').value.trim() ? await api('GET', '/docs?' + new URLSearchParams({ q: $('dq').value })) : { hits: null }; $('hits').innerHTML = hits ? `<div class="panel"><h3>${hits.length}件見つかりました</h3>${hits.map(hitHtml).join('')}</div>` : ''; } catch (x) { fail(x); } };
}
function docDialog(d = { title: '', kind: 'repair', body: '' }) {
  $('dlg').innerHTML = `<form id="doc-form"><h3>${d.id ? '資料を直す' : '資料を登録する'}</h3><label>題名<input id="d-title" required maxlength="120" value="${esc(d.title)}"></label><label>種類<select id="d-kind">${Object.entries(KIND).map(([k, t]) => opt(k, t, d.kind)).join('')}</select></label><label>テキストファイルから読み込む（.txt、.md）<input type="file" id="d-file" accept=".txt,.md,text/plain"></label><label>本文（見出しの行は「# 」で始めると、出典に表示されます）<textarea id="d-body" rows="12" required maxlength="400000">${esc(d.body)}</textarea></label><div class="row" style="margin-top:16px"><button class="go">保存</button><button type="button" data-close>やめる</button></div></form>`;
  $('d-file').onchange = async e => { const f = e.target.files[0]; if (!f) return; if (f.size > 1.2e6) return toast('ファイルが大きすぎます。分けて登録してください。', true); const b = await f.arrayBuffer(); let t; try { t = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { t = new TextDecoder('shift_jis').decode(b); } $('d-body').value = t; $('d-title').value ||= f.name.replace(/\.\w+$/, ''); };
  $('doc-form').onsubmit = async e => { e.preventDefault(); try { const r = await api(d.id ? 'PUT' : 'POST', '/docs' + (d.id ? '/' + d.id : ''), { title: $('d-title').value, kind: $('d-kind').value, body: $('d-body').value }); $('dlg').close(); toast('保存しました。'); if (location.hash === `#docs?id=${r.id}`) route(); else location.hash = `#docs?id=${r.id}`; } catch (x) { fail(x); } }; $('dlg').showModal();
}

// ---- 集計 ----
async function statsView(from = '', to = '') {
  const s = await api('GET', '/stats?' + new URLSearchParams({ from, to })), bars = (t, a, f = x => x) => `<div class="panel"><h3>${t}</h3>${a.length ? a.slice(0, 12).map(x => `<div class="hbar"><span>${esc(f(x.k))}</span><i style="width:${x.n / a[0].n * 100}%"></i><b>${x.n}</b></div>`).join('') : '<p>まだありません。</p>'}</div>`;
  $('main').innerHTML = `<div class="head"><h2>集計</h2></div><div class="panel row" id="s-f"><label>受付日（から）<input type="date" id="s-from" value="${esc(from)}"></label><label>受付日（まで）<input type="date" id="s-to" value="${esc(to)}"></label></div><div class="tiles"><div class="tile">受付<b>${s.total}<small>件</small></b></div><div class="tile">未完了<b>${s.open}<small>件</small></b></div><div class="tile">診断と実際が同じ<b>${s.hit}<small>／ 完了 ${s.judged}件</small></b></div><div class="tile">完了までの中央値<b>${s.medianHours ?? '—'}<small>時間</small></b></div></div><div class="two">${bars('受付の内容', s.byInput)}${bars('実際の原因', s.byCause)}${bars('対応レベル', s.byLevel, k => `${k} ${LEVELS[k]}`)}${bars('号機', s.byMachine)}</div>`;
  $('s-f').onchange = () => statsView($('s-from').value, $('s-to').value).catch(fail);
}

// ---- 管理 ----
async function adminView(tab = V.tab || 'users') {
  V.tab = tab; const a = await api('GET', '/admin'), T = { users: '利用者', links: 'お客様用リンク', karte: '号機カルテ', ai: 'AIへの送信記録', audit: '操作の記録', keep: 'バックアップ' }, url = t => `${location.origin}/m/${t}`; let h = '';
  if (tab === 'users') h = `${table(['名前', 'ログイン名', '権限', '状態', ''], a.users.map(u => [esc(u.name), esc(u.login), ROLE[u.role], u.active ? '有効' : '停止', `<button data-user="${u.id}">変更</button>`]))}<form class="panel" id="u-new"><h3>利用者を追加</h3><div class="row"><label>名前<input id="u-name" required maxlength="40"></label><label>ログイン名<input id="u-login" required maxlength="40"></label><label>権限<select id="u-role">${Object.entries(ROLE).reverse().map(([k, t]) => opt(k, t)).join('')}</select></label><label>最初のパスワード（10文字以上）<input id="u-pw" type="password" minlength="10" required autocomplete="new-password"></label><button class="go">追加</button></div><p class="ref">受付担当は案件の受付と完了、サービス担当はさらに部品交換・対応表の下書き・資料、管理者はすべてができます。</p></form>`;
  if (tab === 'links') h = `<p class="lead">号機ごとのリンクです。「QRコード」を印刷して機械に貼ると、お客様が自分で診断と連絡ができます。リンクを知っている人は誰でも開けるため、漏れたときは作り直してください。</p>${table(['号機', 'リンク', ''], B.machines.map(m => { const l = a.links.find(x => x.serial === m.id); return [`<span class="nowrap">${esc(m.id)}</span>`, l ? `<a href="${esc(url(l.token))}" target="_blank">${esc(url(l.token))}</a>` : '未発行', `${l ? `<button data-qr="${esc(m.id)}">QRコード</button> ` : ''}<button data-link="${esc(m.id)}">${l ? '作り直す' : '発行する'}</button> ${l ? `<button data-unlink="${esc(m.id)}">止める</button>` : ''}`]; }))}`;
  if (tab === 'karte') h = `<div class="panel"><p>接続先：${esc(a.karte.url)}</p><p>${a.karte.ok ? `接続しています。${dt(a.karte.at)} に読みました。` : `<span class="err">${esc(a.karte.error)}</span>`}</p><button id="sync">今すぐ読み直して、送信待ちを送る</button></div>${table(['登録', '状態', '理由', '試した回数', '案件'], a.outbox.map(o => [esc(o.external_id), PSTATE[o.state], esc(o.error), o.attempts, `<a href="#case-${o.case_id}">開く</a>`]), '送信待ちはありません。')}`;
  if (tab === 'ai') h = `<p class="lead">AIに送った文章を、そのまま残しています。お客様名などを隠した数も確認できます。${a.aiModel ? `使っているAI：${esc(a.aiModel)}` : '今はAIを使わない設定です。'}</p>${a.ai.map(x => `<div class="panel"><b>${dt(x.at)}　${esc(x.who)}</b>　${esc(x.status)}<p class="ref">${esc(x.model)}　隠した箇所 ${x.masked}　${x.tokens_in == null ? '' : `入力 ${x.tokens_in} ／ 出力 ${x.tokens_out} トークン`}</p><details><summary>送った文章と回答</summary><pre>${esc(x.sent)}</pre><pre>${esc(x.received)}</pre></details></div>`).join('') || '<div class="panel"><p>送信はまだありません。</p></div>'}`;
  if (tab === 'audit') h = table(['日時', '人', '操作', '対象', '内容'], a.audit.map(x => [dt(x.at), esc(x.who), esc(x.action), esc(x.target), esc(x.detail)]));
  if (tab === 'keep') h = '<div class="panel"><p>1日1回、自動で保存し、新しい14個を残します。サーバーの故障に備えて、保存先のフォルダを別の場所にもコピーしてください。</p><p>戻すときは、サーバーを止めて <code>node server.js --restore data/backup/ファイル名</code> を実行します。</p><button id="backup">今すぐバックアップ</button></div>' + table(['保存した日時', 'ファイル', '大きさ', ''], a.backups.map(x => [dt(x.at), esc(x.file), `${Math.ceil(x.size / 1024)} KB`, `<a href="/api/admin/backup/${esc(x.file)}">ダウンロード</a>`]), 'まだありません。');
  $('main').innerHTML = `<div class="head"><h2>管理</h2></div><div class="sub-tabs">${Object.entries(T).map(([k, t]) => `<button data-tab="${k}" aria-pressed="${k === tab}">${t}</button>`).join('')}</div>${h}`; V.admin = a;
  if ($('u-new')) $('u-new').onsubmit = async e => { e.preventDefault(); try { await api('POST', '/admin/users', { name: $('u-name').value, login: $('u-login').value, role: $('u-role').value, password: $('u-pw').value }); toast('追加しました。'); await APP.reload(); adminView(); } catch (x) { fail(x); } };
}
// お客様用リンクのQRコード。機械に貼る紙として印刷できる
function qrDialog(serial) {
  const link = `${location.origin}/m/${V.admin.links.find(l => l.serial === serial).token}`, q = qrcode(0, 'M'); q.addData(link); q.make();
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  $('dlg').innerHTML = `<div id="qr-sheet"><div class="qr"><b>${esc(serial)}</b><p>機械の調子が悪いときは、携帯電話で読み取ってください</p>${q.createSvgTag({ cellSize: 6, margin: 24, scalable: true })}<p class="ref">${esc(link)}</p></div></div>${local ? '<p class="err">今は localhost で開いているため、このQRコードは携帯電話から開けません。社内のほかの機器からも使えるアドレスでこの画面を開き直して、印刷してください。</p>' : ''}<div class="row" style="margin-top:16px"><button class="go" id="qr-print">印刷する</button><button data-close>閉じる</button></div>`;
  $('dlg').showModal();
}
function userDialog(u) { $('dlg').innerHTML = `<form id="uf"><h3>${esc(u.name)}</h3><label>権限<select id="e-role">${Object.entries(ROLE).map(([k, t]) => opt(k, t, u.role)).join('')}</select></label><label class="check"><input type="checkbox" id="e-active" ${u.active ? 'checked' : ''}>ログインできる</label><label>新しいパスワード（変えるときだけ）<input id="e-pw" type="password" minlength="10" autocomplete="new-password"></label><div class="row" style="margin-top:16px"><button class="go">保存</button><button type="button" data-close>やめる</button></div></form>`; $('uf').onsubmit = async e => { e.preventDefault(); try { await api('PATCH', '/admin/users/' + u.id, { role: $('e-role').value, active: $('e-active').checked, password: $('e-pw').value || undefined }); $('dlg').close(); toast('保存しました。'); await APP.reload(); adminView(); } catch (x) { fail(x); } }; $('dlg').showModal(); }

// ---- 操作 ----
const changed = () => { V.dirty = true; run(); };
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || !ME) return; const d = b.dataset, i = V.input;
  try {
    if ('close' in d) $('dlg').close();
    else if (d.mode) { if (i.mode !== d.mode) { i.mode = d.mode; i.answers = {}; paintInput(); changed(); } }
    else if (d.sym) { i.symptoms = i.symptoms.includes(d.sym) ? i.symptoms.filter(x => x !== d.sym) : [...i.symptoms, d.sym]; paintInput(); changed(); }
    else if (d.check) { if (i.answers[d.check] === d.opt) delete i.answers[d.check]; else i.answers[d.check] = d.opt; changed(); }
    else if (d.status) { V.f.status = $('f-status').value = V.f.status === d.status ? 'open' : d.status; await loadList(); $('tiles').querySelector(`[data-status="${d.status}"]`)?.focus(); }
    else if (b.id === 'me') { $('dlg').innerHTML = `<form id="mf"><h3>${esc(ME.name)}（${ROLE[ME.role]}）のパスワードを変える</h3><label>今のパスワード<input id="m-cur" type="password" required autocomplete="current-password"></label><label>新しいパスワード（10文字以上）<input id="m-next" type="password" required minlength="10" autocomplete="new-password"></label><div class="row" style="margin-top:16px"><button class="go">変更する</button><button type="button" data-close>やめる</button></div></form>`; $('mf').onsubmit = async x => { x.preventDefault(); try { await api('POST', '/password', { current: $('m-cur').value, next: $('m-next').value }); $('dlg').close(); ME = null; login(); toast('変更しました。新しいパスワードでログインしてください。'); } catch (y) { fail(y); } }; $('dlg').showModal(); }
    else if (b.id === 'logout') { await api('POST', '/logout', {}); ME = null; login(); }
    else if (b.id === 'create') { b.disabled = true; try { const r = await api('POST', '/cases', { serial: V.serial, input: i, contact: $('contact').value, phone: $('phone').value }); V.dirty = false; toast(`${r.no} を受け付けました。`); location.hash = `#case-${r.id}`; } finally { b.disabled = false; } }
    else if (b.id === 'ask-ai') await askAi(b);
    else if (b.id === 'save-diag') { const r = await api('PUT', `/cases/${V.c.id}/diagnosis`, { rev: V.c.rev, input: i }); await caseView(V.c.id, r); toast('診断を保存しました。'); }
    else if (b.id === 'c-save') { const r = await api('PATCH', '/cases/' + V.c.id, { rev: V.c.rev, assignee: $('c-assignee').value || null, visit_date: $('c-visit').value || null, status: $('c-status').value, contact: $('c-contact').value, phone: $('c-phone').value }); await caseView(V.c.id, r); toast('保存しました。'); }
    else if (b.id === 'reopen') { $('dlg').innerHTML = `<form id="rf"><h3>案件を再開する</h3><label>理由<input id="r-why" required maxlength="500"></label><div class="row" style="margin-top:16px"><button class="go">再開する</button><button type="button" data-close>やめる</button></div></form>`; $('rf').onsubmit = async x => { x.preventDefault(); try { const r = await api('POST', `/cases/${V.c.id}/reopen`, { rev: V.c.rev, reason: $('r-why').value }); $('dlg').close(); await caseView(V.c.id, r); } catch (y) { fail(y); } }; $('dlg').showModal(); }
    else if (b.id === 'add-part') { await APP.reload(); partDialog(); }
    else if (d.cancel) { await caseView(V.c.id, await api('POST', `/outbox/${encodeURIComponent(d.cancel)}/cancel`, {})); toast('取り消しました。'); }
    else if (b.id === 'copy-sheet') { try { await navigator.clipboard.writeText($('sheet').textContent); toast('コピーしました。'); } catch { getSelection().selectAllChildren($('sheet')); toast('選択しました。Ctrl+C でコピーしてください。'); } }
    else if (b.id === 'print-sheet') { $('printarea').textContent = $('sheet').textContent; print(); }
    else if (d.tab && V.tab) await adminView(d.tab);
    else if (d.user) userDialog(V.admin.users.find(u => u.id === +d.user));
    else if (d.link) { if (b.textContent === '作り直す' && !confirm('今のリンクは使えなくなります。作り直しますか。')) return; await api('POST', '/admin/links/' + encodeURIComponent(d.link), {}); await adminView(); }
    else if (d.qr) qrDialog(d.qr);
    else if (b.id === 'qr-print') { $('printarea').innerHTML = $('qr-sheet').innerHTML; print(); }
    else if (d.unlink) { if (confirm('このリンクを止めますか。お客様は開けなくなります。')) { await api('DELETE', '/admin/links/' + encodeURIComponent(d.unlink), {}); await adminView(); } }
    else if (b.id === 'sync') { b.disabled = true; await api('POST', '/admin/sync', {}); await APP.reload(); await adminView(); }
    else if (b.id === 'backup') { const r = await api('POST', '/admin/backup', {}); await adminView(); toast(`保存しました：${r.file}`); }
    else if (d.deldoc) { if (confirm('この資料を削除しますか。元に戻せません。')) { await api('DELETE', '/docs/' + d.deldoc, {}); await docsView(); } }
  } catch (x) { fail(x); }
});
document.addEventListener('change', e => { const t = e.target; if (!V.input) return; if (t.id === 'machine') { V.serial = t.value; mInfo(); run(); } else if (t.id === 'alarm') { V.input.alarm = t.value; V.input.answers = {}; changed(); } else if ('danger' in t.dataset) { V.input.dangers = [...document.querySelectorAll('[data-danger]:checked')].map(x => x.value); changed(); } });
let tm; document.addEventListener('input', e => { if (e.target.id === 'text' && V.input) { V.input.text = e.target.value; V.dirty = true; clearTimeout(tm); tm = setTimeout(run, 500); } });
document.addEventListener('submit', async e => { const f = e.target.id; if (!['note', 'close'].includes(f)) return; e.preventDefault(); try {
  if (V.dirty) return toast('診断の変更がまだ保存されていません。先に「診断の変更を保存」を押してください。', true);
  if (f === 'note') await caseView(V.c.id, await api('POST', `/cases/${V.c.id}/notes`, { text: $('n-text').value })); else { const r = await api('POST', `/cases/${V.c.id}/close`, { rev: V.c.rev, actual_cause: $('x-cause').value, resolution: $('x-text').value, safe: $('x-safe')?.checked }); await caseView(V.c.id, r); toast('完了にしました。'); } } catch (x) { fail(x); } });
addEventListener('hashchange', route); addEventListener('beforeunload', e => { if (V.dirty) e.preventDefault(); });
boot().catch(e => { $('main').innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p></div>`; });
}
