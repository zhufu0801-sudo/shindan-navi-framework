'use strict';
// 業務の処理と HTTP の窓口。診断は必ずサーバー側で行う。
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const E = require('./engine'), S = require('./safety'), RB = require('./rulebook'), AI = require('./ai');

class Bad extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
const need = (ok, msg, status = 400) => { if (!ok) throw new Bad(status, msg); };
const str = (v, max, name, required) => { const s = v == null ? '' : String(v).trim(); need(!required || s, `${name}を入力してください`); need(s.length <= max, `${name}は${max}文字までです`); return s; };
const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const STATUS = { new: '受付', working: '対応中', visit: '訪問予定', closed: '完了' };
const ROLES = { admin: '管理者', service: 'サービス担当', support: '受付担当' };

module.exports = function createApp({ db, karte, auth, docs, config }) {
  const now = config.now || (() => new Date().toISOString());
  const today = () => new Date(Date.parse(now()) + 9 * 36e5).toISOString().slice(0, 10); // 日本時間
  const audit = (who, action, target, detail = '') => db.run('INSERT INTO audit(at,who,action,target,detail) VALUES(?,?,?,?,?)', now(), who, action, String(target), typeof detail === 'string' ? detail : JSON.stringify(detail));
  const event = (id, who, type, body) => db.run('INSERT INTO case_events(case_id,at,who,type,body) VALUES(?,?,?,?,?)', id, now(), who, type, body);

  // ---- 対応表 ----
  const ruleCache = new Map();
  function rules(version) {
    const row = version ? null : db.get("SELECT version FROM rulesets WHERE status='published'"), v = version || row?.version;
    if (!v) throw new Bad(503, '公開中の対応表がありません');
    if (!ruleCache.has(v)) { const r = db.get("SELECT body FROM rulesets WHERE version=? AND status!='draft'", v); need(r, '対応表が見つかりません', 404); ruleCache.set(v, RB.compile(JSON.parse(r.body))); }
    return { version: v, R: ruleCache.get(v) };
  }
  // ---- 診断 ----
  function cleanInput(i, R) {
    need(i && typeof i === 'object', '入力がありません');
    const text = str(i.text, 1000, '状況の説明');
    const mode = i.mode === 'symptom' ? 'symptom' : 'alarm';
    const found = S.detect(text), dangers = [...new Set([...(Array.isArray(i.dangers) ? i.dangers : []), ...found])].filter(d => S.dangers.some(x => x.id === d));
    const alarm = mode === 'alarm' ? String(i.alarm || '') : '';
    if (mode === 'alarm' && alarm) need(R.alarms.some(a => a.code === alarm), 'そのアラームは対応表にありません');
    const symptoms = mode === 'symptom' ? (Array.isArray(i.symptoms) ? i.symptoms : []).filter(x => R.symptoms.some(s => s.id === x)) : [];
    const answers = {};
    for (const [c, o] of Object.entries(i.answers || {})) if (Object.hasOwn(R.checks, c) && R.checks[c].options.some(x => x.id === o)) answers[c] = o;
    return { mode, alarm, symptoms, dangers, answers, text };
  }
  const history = serial => db.all("SELECT serial machine, actual_cause actual, substr(closed_at,1,10) date, id FROM cases WHERE serial=? AND status='closed' AND actual_cause IS NOT NULL", serial);
  function diagnose(input, machine, R, day = today(), skip) { return E.diagnose(input, R, machine, day, history(machine.id).filter(h => h.id !== skip)); }
  const summary = r => ({ status: r.status, level: r.level || null, candidates: r.candidates.map(c => ({ id: c.id, name: c.name, score: c.score })), reasons: r.reasons, danger: r.danger?.map(d => d.label) || [], recurrence: r.recurrence || null });
  // 危険ありは必ず担当者（レベル2以上）で受ける
  const levelOf = r => r.status === 'ok' ? r.level : 2;
  const staffView = (r, m, data) => ({ ...r, dropped: r.dropped.map(c => ({ id: c.id, name: c.name })), candidates: r.candidates.map(c => ({ ...c, parts: E.partsFor(c, m, data.stock) })) });
  async function machineOf(serial) { const data = await karte.data(), m = data.machines.find(x => x.id === serial); need(m, 'その号機は号機カルテにありません', 404); return { data, m }; }

  function label(input, R) {
    if (input.mode === 'alarm') { const a = R.alarms.find(x => x.code === input.alarm); return a ? `${a.code} ${a.title}` : input.text.slice(0, 40) || '入力なし'; }
    return R.symptoms.filter(s => input.symptoms.includes(s.id)).map(s => s.label).join('、') || input.text.slice(0, 40) || '入力なし';
  }
  function createCase({ input, m, R, version, source, contact, phone, who, assignee = null }) {
    const r = diagnose(input, m, R);
    need(input.dangers.length || r.status !== 'empty' || input.text, 'アラーム、現象、状況の説明のどれかを入力してください');
    return db.tx(() => {
      const y = today().slice(0, 4), last = db.get('SELECT max(CAST(substr(no,8) AS INTEGER)) n FROM cases WHERE no LIKE ?', `C-${y}-%`).n || 0;
      const no = `C-${y}-${String(last + 1).padStart(4, '0')}`, t = now();
      const id = Number(db.run('INSERT INTO cases(no,serial,customer,source,contact,phone,input,rule_version,result,level,top_cause,danger,assignee,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        no, m.id, m.customer, source, contact, phone, JSON.stringify(input), version, JSON.stringify(summary(r)), levelOf(r), r.candidates[0]?.id || null, input.dangers.length ? 1 : 0, assignee, t, t).lastInsertRowid);
      event(id, who, 'create', source === 'customer' ? 'お客様の画面から受け付けました' : '受け付けました'); audit(who, '案件を作成', no);
      return { id, no };
    });
  }
  const unpack = c => ({ ...c, input: JSON.parse(c.input), result: JSON.parse(c.result) });
  const caseRow = id => { const c = db.get('SELECT c.*, u.name assignee_name FROM cases c LEFT JOIN users u ON u.id=c.assignee WHERE c.id=?', id); need(c, '案件が見つかりません', 404); return unpack(c); };
  async function caseDetail(id) {
    const c = caseRow(id), { R } = rules(c.rule_version); let data = await karte.data(), voided = false;
    for (const o of db.all("SELECT external_id FROM outbox WHERE case_id=? AND state='sent'", id)) {
      if (!karte.status().ok) break;
      const v = await karte.checkVoided(o.external_id);
      if (v) voided = true;
      if (v) db.tx(() => { if (db.run("UPDATE outbox SET state='cancelled', error=? WHERE external_id=? AND state='sent'", `号機カルテ側で取り消し：${v.reason}`, o.external_id).changes) event(id, '号機カルテ連携', 'part', `部品交換の登録が号機カルテ側で取り消されました（${v.reason || '理由なし'}）`); });
    }
    if (voided) data = await karte.data(true); // 取り消しで部品と在庫が元に戻っている
    const m = data.machines.find(x => x.id === c.serial) || null;
    const r = m ? diagnose(c.input, m, R, c.status === 'closed' ? c.closed_at.slice(0, 10) : today(), c.id) : null;
    return { ...c, label: label(c.input, R), live: r && staffView(r, m, data), machine: m, checks: R.checks, actual_name: causeName(c.actual_cause, R),
      events: db.all('SELECT at,who,type,body FROM case_events WHERE case_id=? ORDER BY id DESC', id),
      parts: db.all('SELECT external_id,payload,state,error,at,who FROM outbox WHERE case_id=? ORDER BY at', id).map(o => ({ ...o, payload: JSON.parse(o.payload) })),
      related: db.all('SELECT id,no,status,created_at,input,rule_version FROM cases WHERE serial=? AND id!=? ORDER BY id DESC LIMIT 5', c.serial, id).map(x => ({ id: x.id, no: x.no, status: x.status, created_at: x.created_at, label: label(JSON.parse(x.input), rules(x.rule_version).R) })), karte: karte.status() };
  }
  const causeName = (id, R) => id === 'other' ? 'その他' : id ? (R.causes[id]?.name || rules().R.causes[id]?.name || id) : null;
  function lock(id, rev) { const c = caseRow(id); if (c.rev !== rev) throw new Bad(409, 'ほかの人が先に更新しました。画面を読み直してください。'); return c; }
  const touch = (id, set, ...v) => db.run(`UPDATE cases SET ${set}${set ? ',' : ''} updated_at=?, rev=rev+1 WHERE id=?`, ...v, now(), id);

  const list = q => {
    const w = [], p = [];
    if (q.status === 'open') w.push("c.status!='closed'"); else if (STATUS[q.status]) { w.push('c.status=?'); p.push(q.status); }
    if (q.machine) { w.push('c.serial=?'); p.push(q.machine); }
    if (/^\d+$/.test(q.assignee || '')) { w.push('c.assignee=?'); p.push(+q.assignee); } else if (q.assignee === 'none') w.push('c.assignee IS NULL');
    if (/^[123]$/.test(q.level || '')) { w.push('c.level=?'); p.push(+q.level); }
    if (q.q) { const k = `%${String(q.q).replace(/[\\%_]/g, '\\$&')}%`; w.push("(c.no LIKE ? ESCAPE '\\' OR c.serial LIKE ? ESCAPE '\\' OR c.customer LIKE ? ESCAPE '\\' OR c.input LIKE ? ESCAPE '\\' OR c.resolution LIKE ? ESCAPE '\\')"); p.push(k, k, k, k, k); }
    return db.all(`SELECT c.*, u.name assignee_name FROM cases c LEFT JOIN users u ON u.id=c.assignee ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY (c.status='closed'), c.danger DESC, c.id DESC LIMIT 1000`, ...p).map(unpack)
      .map(c => { const { R } = rules(c.rule_version); return { id: c.id, no: c.no, serial: c.serial, customer: c.customer, label: label(c.input, R), level: c.level, danger: c.danger, status: c.status, source: c.source, assignee_name: c.assignee_name, visit_date: c.visit_date, created_at: c.created_at, closed_at: c.closed_at, top: causeName(c.top_cause, R), actual: causeName(c.actual_cause, R), resolution: c.resolution, miss: !!(c.actual_cause && c.top_cause !== c.actual_cause) }; });
  };

  // ---- 窓口 ----  role: 誰が使えるか
  const any = ['admin', 'service', 'support'], fix = ['admin', 'service'], adm = ['admin'];
  const routes = [];
  const on = (method, pattern, role, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), role, fn });

  on('GET', '/api/me', null, ({ user, token, host, res }) => {
    // 試用版は自動でログインする。自分でログアウトしたあと（sid=out）は、ほかの利用者で試せるように画面を出す
    if (config.demo && !user && token !== 'out' && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host || '')) { const r = auth.demoLogin(); if (r) { cookie(res, r); user = r.user; } }
    return { user, setup: !db.get('SELECT id FROM users LIMIT 1'), demo: !!config.demo };
  });
  const cookie = (res, r) => res.setHeader('set-cookie', `sid=${r.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${r.maxAge}${config.secureCookie ? '; Secure' : ''}`);
  on('POST', '/api/setup', null, ({ body, res, ip }) => {
    need(!db.get('SELECT id FROM users LIMIT 1'), '設定は済んでいます', 409);
    need(config.setupCode && crypto.timingSafeEqual(crypto.createHash('sha256').update(String(body.code || '')).digest(), crypto.createHash('sha256').update(config.setupCode).digest()), '設定コードが違います', 403);
    addUser({ ...body, role: 'admin' }, '初期設定'); return doLogin(body.login, body.password, ip, res);
  });
  const doLogin = (login, password, ip, res) => { const r = auth.login(String(login || ''), String(password || ''), ip); if (r.error) throw new Bad(r.status, r.error); cookie(res, r); return { user: r.user }; };
  on('POST', '/api/login', null, ({ body, ip, res }) => doLogin(body.login, body.password, ip, res));
  on('POST', '/api/logout', null, ({ token, res }) => { auth.logout(token); res.setHeader('set-cookie', config.demo ? 'sid=out; HttpOnly; SameSite=Lax; Path=/' : 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); return {}; });
  on('POST', '/api/password', any, ({ body, user, res }) => {
    if (auth.login(user.login, String(body.current || ''), 'pw').error) throw new Bad(403, '今のパスワードが違います');
    checkPw(body.next); db.run('UPDATE users SET pass=? WHERE id=?', auth.hashPassword(body.next), user.id); auth.dropSessions(user.id); audit(user.name, 'パスワードを変更', user.login); res.setHeader('set-cookie', 'sid=; Path=/; Max-Age=0'); return {};
  });

  on('GET', '/api/base', any, async () => { const d = await karte.data(), { R, version } = rules(); return { today: today(), machines: d.machines.map(m => ({ id: m.id, model: m.model, power: m.power, options: m.options || {}, shipped: m.shipped, customer: m.customer, area: m.area })), rules: { version, alarms: R.alarms, symptoms: R.symptoms, checks: R.checks, causes: R.causes, approvedL1: R.approvedL1 }, dangers: S.dangers, positions: d.positions, sites: d.sites, stock: d.stock, linked: !!d.linked, users: db.all('SELECT id,name,role FROM users WHERE active=1 ORDER BY name'), karte: karte.status(), ai: !!config.aiModel, karteLink: config.karteLink, zhizhuLink: config.zhizhuLink || '' }; });
  on('POST', '/api/diagnose', any, async ({ body }) => { const { data, m } = await machineOf(body.serial), { R, version } = rules(), input = cleanInput(body.input, R); return { version, input, machine: m, result: staffView(diagnose(input, m, R), m, data) }; });

  on('GET', '/api/cases', any, ({ query }) => ({ cases: list(query), today: today() }));
  on('POST', '/api/cases', any, async ({ body, user }) => { const { m } = await machineOf(body.serial), { R, version } = rules(); return createCase({ input: cleanInput(body.input, R), m, R, version, source: 'staff', contact: str(body.contact, 80, 'お名前'), phone: str(body.phone, 30, '電話番号'), who: user.name, assignee: user.id }); });
  on('GET', '/api/cases/:id', any, ({ p }) => caseDetail(+p.id));
  on('PATCH', '/api/cases/:id', any, async ({ p, body, user }) => {
    const id = +p.id;
    db.tx(() => {
      const c = lock(id, body.rev); need(c.status !== 'closed', '完了した案件は、再開してから直してください', 409);
      const log = [];
      if ('assignee' in body) { const u = body.assignee ? db.get('SELECT id,name FROM users WHERE id=? AND active=1', +body.assignee) : null; need(!body.assignee || u, '担当者が見つかりません'); if ((u?.id || null) !== c.assignee) { db.run('UPDATE cases SET assignee=? WHERE id=?', u?.id || null, id); log.push(`担当：${u?.name || 'なし'}`); } }
      if ('contact' in body) db.run('UPDATE cases SET contact=?, phone=? WHERE id=?', str(body.contact, 80, 'お名前'), str(body.phone, 30, '電話番号'), id);
      if ('visit_date' in body && (body.visit_date || null) !== c.visit_date) { need(!body.visit_date || isDate(body.visit_date), '訪問日が正しくありません'); db.run('UPDATE cases SET visit_date=? WHERE id=?', body.visit_date || null, id); log.push(`訪問日：${body.visit_date || 'なし'}`); }
      if ('status' in body && body.status !== c.status) { need(['new', 'working', 'visit'].includes(body.status), '状態が正しくありません'); if (body.status === 'visit') need(db.get('SELECT visit_date d FROM cases WHERE id=?', id).d, '訪問日を入力してください'); db.run('UPDATE cases SET status=? WHERE id=?', body.status, id); log.push(`状態：${STATUS[body.status]}`); }
      touch(id, ''); if (log.length) event(id, user.name, 'change', log.join('、'));
    });
    return caseDetail(id);
  });
  on('PUT', '/api/cases/:id/diagnosis', any, async ({ p, body, user }) => {
    const id = +p.id, c0 = caseRow(id), { m } = await machineOf(c0.serial), { R, version } = rules(), input = cleanInput(body.input, R), r = diagnose(input, m, R, today(), id);
    db.tx(() => { const c = lock(id, body.rev); need(c.status !== 'closed', '完了した案件は、再開してから直してください', 409);
      touch(id, 'input=?,rule_version=?,result=?,level=?,top_cause=?,danger=?', JSON.stringify(input), version, JSON.stringify(summary(r)), levelOf(r), r.candidates[0]?.id || null, input.dangers.length ? 1 : 0);
      event(id, user.name, 'diagnosis', r.status === 'stop' ? '診断を更新：危険があるため停止' : `診断を更新：レベル${levelOf(r)}、${r.candidates[0]?.name || '候補なし'}（対応表 第${version}版）`); });
    return caseDetail(id);
  });
  on('POST', '/api/cases/:id/notes', any, ({ p, body, user }) => { caseRow(+p.id); event(+p.id, user.name, 'note', str(body.text, 2000, 'メモ', true)); db.run('UPDATE cases SET updated_at=? WHERE id=?', now(), +p.id); return caseDetail(+p.id); });
  on('POST', '/api/cases/:id/parts', fix, async ({ p, body, user }) => {
    const id = +p.id, c0 = caseRow(id); need(c0.status !== 'closed', '完了した案件には登録できません', 409);
    const data = await karte.data(true), m = data.machines.find(x => x.id === c0.serial); need(m, 'その号機は号機カルテにありません', 404);
    need(isDate(body.date) && body.date <= today(), '交換日は今日までの日付にしてください');
    need(body.site == null || data.sites.some(s => s.code === body.site), '出庫元が正しくありません');
    need(Array.isArray(body.changes) && body.changes.length && body.changes.length <= 20, '交換した部品を選んでください');
    const seen = new Set(), changes = body.changes.map(x => {
      const cur = m.parts[x.position], pos = data.positions.find(y => y.code === x.position); need(cur && pos, '部位が正しくありません'); need(!seen.has(x.position), `${pos.name}が重複しています`); seen.add(x.position);
      const st = Object.hasOwn(data.stock, x.to) ? data.stock[x.to] : null; need(st, `型番 ${x.to} は号機カルテにありません`); need(st.category === pos.category, `${x.to} は${pos.name}に使う部品ではありません`);
      need(Number.isInteger(x.qty) && x.qty > 0 && x.qty <= cur.qty, `${pos.name}の数量は1〜${cur.qty}です`);
      need(cur.pn === x.to || x.qty === cur.qty, `${pos.name}は、別の型番に替えるときは${cur.qty}個すべてを交換してください`);
      return { position: x.position, from: cur.pn, to: x.to, qty: x.qty };
    });
    const names = changes.map(x => `${m.parts[x.position].position} ${x.from || '未確認'} → ${x.to} ×${x.qty}`).join('、');
    db.tx(() => {
      need(!db.all("SELECT payload FROM outbox WHERE case_id IN (SELECT id FROM cases WHERE serial=?) AND state='pending'", c0.serial).some(o => JSON.parse(o.payload).changes.some(y => seen.has(y.position))), '同じ部位の未送信の登録があります。先に送信するか取り消してください', 409);
      const n = db.get('SELECT count(*) n FROM outbox WHERE case_id=?', id).n + 1, ext = `shindan-${c0.no}-${n}`;
      const payload = { externalId: ext, serial: c0.serial, date: body.date, type: 'replace', title: `${changes.map(x => m.parts[x.position].position).join('・')}を交換`, note: str(body.note, 500, 'メモ'), source: `故障診断 案件 ${c0.no}`, site: body.site ?? null, changes };
      db.run('INSERT INTO outbox(external_id,case_id,payload,at,who) VALUES(?,?,?,?,?)', ext, id, JSON.stringify(payload), now(), user.name);
      event(id, user.name, 'part', `部品交換を登録：${names}`); audit(user.name, '部品交換を登録', c0.no, names); touch(id, '');
    });
    await karte.flush(); await karte.data(true); return caseDetail(id);
  });
  on('POST', '/api/outbox/:ext/cancel', fix, async ({ p, user }) => { const o = db.get('SELECT * FROM outbox WHERE external_id=?', p.ext); need(o, '見つかりません', 404);
    db.tx(() => { const n = db.run("UPDATE outbox SET state='cancelled' WHERE external_id=? AND (state='rejected' OR (state='pending' AND attempts=0))", p.ext).changes; need(n, '一度送信を試みた登録は、相手に届いている可能性があるため取り消せません。号機カルテで確認してください。', 409); event(o.case_id, user.name, 'part', '部品交換の登録を取り消しました'); }); return caseDetail(o.case_id); });
  on('POST', '/api/cases/:id/close', any, async ({ p, body, user }) => {
    const id = +p.id, { R } = rules(), cause = String(body.actual_cause || ''); need(cause === 'other' || Object.hasOwn(R.causes, cause), '実際の原因を選んでください');
    const text = str(body.resolution, 2000, '対応内容', true);
    db.tx(() => { const c = lock(id, body.rev); need(c.status !== 'closed', 'すでに完了しています', 409);
      const w = db.get("SELECT count(*) n FROM outbox WHERE case_id=? AND state='rejected'", id).n; need(!w, '号機カルテに受け付けられなかった部品交換があります。直すか取り消してから完了してください', 409);
      need(!c.danger || body.safe === true, '危険があった案件です。安全を確認したことにチェックを入れてください');
      touch(id, "status='closed',actual_cause=?,resolution=?,closed_at=?", cause, text, new Date(Date.parse(now()) + 9 * 36e5).toISOString().slice(0, 19)); event(id, user.name, 'close', `完了：${causeName(cause, R)}。${text}${c.danger ? '（安全を確認済み）' : ''}`); audit(user.name, '案件を完了', c.no, causeName(cause, R)); });
    return caseDetail(id);
  });
  on('POST', '/api/cases/:id/reopen', any, ({ p, body, user }) => { const id = +p.id, why = str(body.reason, 500, '再開の理由', true); db.tx(() => { const c = lock(id, body.rev); need(c.status === 'closed', '完了していません', 409); touch(id, "status='working',actual_cause=NULL,closed_at=NULL"); event(id, user.name, 'change', `再開：${why}`); audit(user.name, '案件を再開', c.no, why); }); return caseDetail(id); });

  // AIの候補（社内だけ）
  let aiBusy = 0;
  on('POST', '/api/ai', any, async ({ body, user }) => {
    const { m, data } = await machineOf(body.serial), { R } = rules(), input = cleanInput(body.input, R);
    need(!input.dangers.length, '危険があるため、AIは使いません。すぐに担当者が対応してください', 409);
    const text = [label(input, R), input.text, ...Object.entries(input.answers).map(([c, o]) => `${R.checks[c].q} ${R.checks[c].options.find(x => x.id === o).label}`)].filter((x, i, a) => x && a.indexOf(x) === i).join('\n');
    const sources = docs.search(`${label(input, R)} ${input.text}`, 8); if (!sources.length) return { sources, candidates: [], message: '関係する資料が見つかりません。資料を登録するか、説明を詳しくしてください。' };
    if (!config.aiModel) return { sources, candidates: [], message: 'AIの接続が設定されていないため、資料の検索結果だけを表示します。' };
    need(aiBusy < 3, '混み合っています。少し待ってからもう一度押してください', 429);
    const today0 = now().slice(0, 10); need(db.get('SELECT count(*) n FROM ai_calls WHERE substr(at,1,10)=?', today0).n < config.aiDailyLimit, '今日のAIの利用回数の上限に達しました', 429);
    aiBusy++; let r;
    const before = db.run("INSERT INTO ai_calls(at,who,case_id,model,sent,masked,status) VALUES(?,?,?,?,'',0,'送信中')", now(), user.name, body.case_id || null, config.aiModel).lastInsertRowid;
    try { r = await AI.suggest({ text, sources, machines: data.machines, people: [str(body.contact, 80, 'お名前'), body.case_id ? caseRow(+body.case_id).contact : ''], model: `${m.model} ${m.power}`, R, send: config.aiSend }); }
    catch (e) { console.error('AI:', e.status || '', e.message); db.run('UPDATE ai_calls SET status=? WHERE id=?', `失敗 ${e.status || e.name}`, before); return { sources, candidates: [], message: 'AIに接続できませんでした。資料の検索結果だけを表示します。' }; } finally { aiBusy--; }
    db.run('UPDATE ai_calls SET sent=?,masked=?,status=?,received=?,tokens_in=?,tokens_out=?,model=? WHERE id=?', r.sent, r.masked, r.error || `候補 ${r.candidates.length}、除外 ${r.dropped}`, r.received || '', r.usage?.in ?? null, r.usage?.out ?? null, r.model || config.aiModel, before);
    return { sources, candidates: r.candidates || [], dropped: r.dropped || 0, message: r.error || (r.candidates.length ? '' : '資料の中に、根拠を確かめられる候補はありませんでした。') };
  });

  // 対応表の編集
  const draft = () => { const d = db.get("SELECT * FROM rulesets WHERE status='draft'"); return d && { ...d, body: JSON.parse(d.body) }; };
  const positions = async () => { const p = (await karte.data()).positions.map(x => x.code); return p.length ? p : null; };
  const ruleState = async () => { const d = draft(), { version } = rules(); return { published: version, body: rules().R, draft: d, issues: d ? RB.validate(d.body, await positions()) : [], versions: db.all("SELECT version,status,note,author,updated_at,published_at FROM rulesets WHERE status!='draft' ORDER BY version DESC") }; };
  on('GET', '/api/rules', any, ruleState);
  on('POST', '/api/rules/draft', fix, async ({ body, user }) => { need(!draft(), '編集中の下書きがあります', 409); const from = db.get("SELECT version,body FROM rulesets WHERE version=? AND status!='draft'", +body.from || rules().version); need(from, 'その版はありません', 404); const v = db.get('SELECT max(version) v FROM rulesets').v + 1; db.run("INSERT INTO rulesets(version,status,body,note,author,updated_at) VALUES(?,'draft',?,?,?,?)", v, from.body, `第${from.version}版から作成`, user.name, now()); audit(user.name, '対応表の下書きを作成', `第${v}版`); return ruleState(); });
  on('PUT', '/api/rules/draft', fix, async ({ body, user }) => { const d = draft(); need(d, '下書きがありません', 404); need(d.rev === body.rev, 'ほかの人が先に下書きを更新しました。読み直してください', 409); need(body.body && typeof body.body === 'object', '内容がありません'); const { causes, checks, alarms, symptoms, approvedL1, recurDays, recurCount } = body.body;
    const next = { causes, checks, alarms, symptoms, approvedL1, recurDays, recurCount }; need(!RB.validate(next).some(i => i.msg === '対応表の形が正しくありません'), '対応表の形が正しくありません');
    db.run('UPDATE rulesets SET body=?,author=?,updated_at=?,rev=rev+1 WHERE version=?', JSON.stringify(next), user.name, now(), d.version); return ruleState(); });
  on('DELETE', '/api/rules/draft', fix, async ({ user }) => { const d = draft(); need(d, '下書きがありません', 404); db.run('DELETE FROM rulesets WHERE version=?', d.version); audit(user.name, '対応表の下書きを破棄', `第${d.version}版`); return ruleState(); });
  // 公開すると、これまでの案件の診断がどう変わるか
  on('GET', '/api/rules/impact', fix, async () => { const d = draft(); need(d, '下書きがありません', 404); const issues = RB.validate(d.body, await positions()); need(!issues.some(i => i.type === 'error'), '先に点検の指摘を直してください', 409);
    const R = RB.compile(d.body), cur = rules().R, data = await karte.data(), out = []; let n = 0;
    for (const c of db.all('SELECT * FROM cases ORDER BY id DESC LIMIT 300').map(unpack)) { const m = data.machines.find(x => x.id === c.serial); if (!m) continue; n++; const day = c.created_at.slice(0, 10); const run = X => { const r = diagnose(c.input, m, X, day, c.id); return { level: levelOf(r), top: r.candidates[0]?.id || null }; }; const a = run(cur), b = run(R);
      if (a.level !== b.level || a.top !== b.top) out.push({ no: c.no, id: c.id, label: label(c.input, cur), before: { level: a.level, name: causeName(a.top, cur) }, after: { level: b.level, name: b.top ? R.causes[b.top].name : null }, actual: causeName(c.actual_cause, cur), better: c.actual_cause ? (b.top === c.actual_cause) - (a.top === c.actual_cause) : 0 }); }
    return { checked: n, changed: out }; });
  on('POST', '/api/rules/publish', adm, async ({ body, user }) => { const pos = await positions(); db.tx(() => { const d = draft(); need(d, '下書きがありません', 404); need(d.rev === body.rev, 'ほかの人が先に下書きを更新しました。読み直してください', 409); const e = RB.validate(d.body, pos).filter(i => i.type === 'error'); need(!e.length, `点検の指摘が${e.length}件残っています`, 409); const note = str(body.note, 300, '変更の内容', true); db.run("UPDATE rulesets SET status='archived' WHERE status='published'"); db.run("UPDATE rulesets SET status='published',note=?,published_at=?,author=? WHERE version=?", note, now(), user.name, d.version); audit(user.name, '対応表を公開', `第${d.version}版`, note); }); return ruleState(); });

  // 資料
  on('GET', '/api/docs', any, ({ query }) => query.q ? { hits: docs.search(query.q, 20) } : { docs: db.all('SELECT id,title,kind,author,updated_at,length(body) size FROM docs ORDER BY updated_at DESC') });
  on('GET', '/api/docs/:id', any, ({ p }) => { const d = db.get('SELECT * FROM docs WHERE id=?', +p.id); need(d, '資料が見つかりません', 404); return d; });
  const saveDoc = ({ p, body, user }) => { need(['manual', 'repair', 'note'].includes(body.kind), '種類を選んでください'); if (p.id) need(db.get('SELECT id FROM docs WHERE id=?', +p.id), '資料が見つかりません', 404); const t = str(body.title, 120, '題名', true); const id = docs.save({ id: p.id ? +p.id : null, title: t, kind: body.kind, body: str(body.body, 400000, '本文', true), author: user.name, at: now() }); audit(user.name, '資料を保存', t); return { id }; };
  on('POST', '/api/docs', fix, saveDoc); on('PUT', '/api/docs/:id', fix, saveDoc);
  on('DELETE', '/api/docs/:id', adm, ({ p, user }) => { const d = db.get('SELECT title FROM docs WHERE id=?', +p.id); need(d, '資料が見つかりません', 404); docs.remove(+p.id); audit(user.name, '資料を削除', d.title); return {}; });

  // 集計と書き出し
  on('GET', '/api/stats', any, ({ query }) => {
    const from = isDate(query.from || '') ? query.from : '0000', to = isDate(query.to || '') ? query.to : '9999'; const { R } = rules();
    const cs = db.all("SELECT * FROM cases").filter(c => { const d = new Date(Date.parse(c.created_at) + 9 * 36e5).toISOString().slice(0, 10); return d >= from && d <= to; });
    const count = f => { const m = {}; for (const c of cs) { const k = f(c); if (k != null) m[k] = (m[k] || 0) + 1; } return Object.entries(m).map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n); };
    const closed = cs.filter(c => c.status === 'closed'), judged = closed.filter(c => !c.danger), hit = judged.filter(c => c.top_cause === c.actual_cause).length;
    const hrs = closed.map(c => (Date.parse(c.closed_at + '+09:00') - Date.parse(c.created_at)) / 36e5).sort((a, b) => a - b);
    return { total: cs.length, open: cs.length - closed.length, closed: closed.length, judged: judged.length, hit, medianHours: hrs.length ? Math.round((hrs[Math.floor((hrs.length - 1) / 2)] + hrs[Math.ceil((hrs.length - 1) / 2)]) / 2 * 10) / 10 : null, byLevel: count(c => c.level), byInput: count(c => label(JSON.parse(c.input), rules(c.rule_version).R)), byCause: count(c => c.actual_cause).map(x => ({ ...x, k: causeName(x.k, R) })), byMachine: count(c => c.serial) };
  });
  on('GET', '/api/export.csv', any, ({ res, user }) => { const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }; const rows = [['案件番号', '受付', '号機', 'お客様', '内容', 'レベル', '状態', '担当', '診断', '実際の原因', '対応内容', '完了'], ...list({}).map(c => [c.no, c.created_at, c.serial, c.customer, c.label, c.level, STATUS[c.status], c.assignee_name, c.top, c.actual, c.resolution, c.closed_at])]; audit(user.name, 'CSVを書き出し', `${rows.length - 1}件`); res.setHeader('content-type', 'text/csv; charset=utf-8'); res.setHeader('content-disposition', `attachment; filename="cases-${today()}.csv"`); res.end('\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')); return null; });

  // 管理
  const checkPw = p => need(typeof p === 'string' && p.length >= 10 && p.length <= 200, 'パスワードは10文字以上にしてください');
  function addUser(b, who) { const login = str(b.login, 40, 'ログイン名', true); need(/^[A-Za-z0-9._-]+$/.test(login), 'ログイン名は半角英数字にしてください'); need(ROLES[b.role], '権限を選んでください'); checkPw(b.password); need(!db.get('SELECT id FROM users WHERE login=?', login), 'そのログイン名は使われています', 409); db.run('INSERT INTO users(login,name,role,pass,created_at) VALUES(?,?,?,?,?)', login, str(b.name, 40, '名前', true), b.role, auth.hashPassword(b.password), now()); audit(who, '利用者を追加', login, ROLES[b.role]); }
  const BACKUP = /^shindan-[\d-]+\.db$/;
  const backups = () => (fs.existsSync(config.backupDir) ? fs.readdirSync(config.backupDir) : []).filter(f => BACKUP.test(f)).map(f => { const s = fs.statSync(path.join(config.backupDir, f)); return { file: f, size: s.size, at: s.mtime.toISOString() }; }).sort((a, b) => b.at.localeCompare(a.at));
  on('GET', '/api/admin', adm, () => ({ users: db.all('SELECT id,login,name,role,active FROM users ORDER BY id'), links: db.all('SELECT serial,token FROM machine_links ORDER BY serial'), audit: db.all('SELECT * FROM audit ORDER BY id DESC LIMIT 200'), ai: db.all('SELECT * FROM ai_calls ORDER BY id DESC LIMIT 100'), outbox: db.all("SELECT external_id,case_id,state,error,attempts,at FROM outbox WHERE state IN ('pending','rejected')"), karte: karte.status(), aiModel: config.aiModel || null, backups: backups() }));
  on('POST', '/api/admin/users', adm, ({ body, user }) => { addUser(body, user.name); return {}; });
  on('PATCH', '/api/admin/users/:id', adm, ({ p, body, user }) => { const u = db.get('SELECT * FROM users WHERE id=?', +p.id); need(u, '利用者が見つかりません', 404); need(ROLES[body.role ?? u.role], '権限を選んでください'); const role = body.role ?? u.role, active = body.active == null ? u.active : +!!body.active;
    db.tx(() => { db.run('UPDATE users SET role=?,active=? WHERE id=?', role, active, u.id); need(db.get("SELECT count(*) n FROM users WHERE role='admin' AND active=1").n, '管理者が一人もいなくなるため、変更できません', 409); if (body.password) { checkPw(body.password); db.run('UPDATE users SET pass=? WHERE id=?', auth.hashPassword(body.password), u.id); } auth.dropSessions(u.id); audit(user.name, '利用者を変更', u.login, `${ROLES[role]}、${active ? '有効' : '停止'}${body.password ? '、パスワード再設定' : ''}`); }); return {}; });
  on('POST', '/api/admin/links/:serial', adm, async ({ p, user }) => { await machineOf(p.serial); db.run('INSERT INTO machine_links VALUES(?,?,?) ON CONFLICT(serial) DO UPDATE SET token=excluded.token,created_at=excluded.created_at', p.serial, crypto.randomBytes(18).toString('base64url'), now()); audit(user.name, 'お客様用リンクを発行', p.serial); return {}; });
  on('DELETE', '/api/admin/links/:serial', adm, ({ p, user }) => { db.run('DELETE FROM machine_links WHERE serial=?', p.serial); audit(user.name, 'お客様用リンクを停止', p.serial); return {}; });
  on('POST', '/api/admin/sync', adm, async () => { await karte.flush(); await karte.data(true); return karte.status(); });
  on('GET', '/api/admin/backup/:file', adm, ({ p, user, res }) => {
    const f = path.join(config.backupDir, p.file); need(BACKUP.test(p.file) && fs.existsSync(f), 'バックアップが見つかりません', 404);
    audit(user.name, 'バックアップをダウンロード', p.file);
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': fs.statSync(f).size, 'content-disposition': `attachment; filename="${p.file}"`, 'cache-control': 'no-store' });
    fs.createReadStream(f).on('error', () => res.destroy()).pipe(res); return null;
  });
  on('POST', '/api/admin/backup', adm, ({ user }) => { const f = db.backup(config.backupDir, now().replace(/[:T]/g, '-').slice(0, 19)); audit(user.name, 'バックアップ', path.basename(f)); return { file: path.basename(f) }; });

  // お客様の画面。号機ごとの専用リンクで開く。社内情報は一切返さない
  const hits = new Map();
  const limit = (key, max, ms) => { const t = Date.now(), a = (hits.get(key) || []).filter(x => x > t - ms); a.push(t); hits.set(key, a); if (hits.size > 5000) hits.clear(); need(a.length <= max, '続けて送信されました。少し待ってからお試しください', 429); };
  const linkOf = async t => { const l = db.get('SELECT serial FROM machine_links WHERE token=?', t); need(l, 'このリンクは使えません。担当者にご連絡ください', 404); return machineOf(l.serial); };
  function customerResult(input, m, R, data) {
    const r = diagnose(input, m, R), v = E.customerView(r, RB.isSafeText);
    return { ...v, checks: (v.checks || []).map(c => ({ id: c, q: R.checks[c].q, options: R.checks[c].options.map(o => ({ id: o.id, label: o.label })) })), input,
      parts: v.cause ? E.partsFor(R.causes[v.cause.id], m, data.stock).filter(p => !p.unverified).map(p => ({ pn: p.pn, name: p.name })) : [] };
  }
  on('GET', '/api/public/:token', null, async ({ p, ip }) => { limit('g' + ip, 120, 6e4); const { m } = await linkOf(p.token), { R } = rules(); return { serial: m.id, model: m.model, power: m.power, demo: !!config.demo, phone: config.supportPhone || '', dangers: S.dangers, alarms: R.alarms.map(a => ({ code: a.code, title: a.title })), symptoms: R.symptoms.map(s => ({ id: s.id, label: s.label })) }; });
  on('POST', '/api/public/:token/diagnose', null, async ({ p, body, ip }) => { limit('d' + ip, 120, 6e4); const { data, m } = await linkOf(p.token), { R } = rules(); return customerResult(cleanInput(body.input, R), m, R, data); });
  on('POST', '/api/public/:token/inquiry', null, async ({ p, body, ip }) => { const { m } = await linkOf(p.token); const { R, version } = rules(), input = cleanInput(body.input, R), contact = str(body.contact, 80, 'お名前', true), phone = str(body.phone, 30, '電話番号', true); need(/\d{4}/.test(phone), '電話番号を確認してください'); limit('i' + m.id, 6, 36e5); return { no: createCase({ input, m, R, version, source: 'customer', contact, phone, who: 'お客様' }).no }; });

  // ---- サーバー ----
  const PUB = path.join(__dirname, '..', 'public'), TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2' };
  const FILES = new Set(fs.existsSync(PUB) ? fs.readdirSync(PUB) : []);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), send = (code, body) => { if (!res.headersSent) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); } res.end(JSON.stringify(body)); };
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('x-frame-options', 'DENY'); res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    try {
      if (!url.pathname.startsWith('/api/')) {
        need(req.method === 'GET' || req.method === 'HEAD', 'Not allowed', 405);
        const f = url.pathname === '/' ? 'index.html' : /^\/m\/[\w-]+$/.test(url.pathname) ? 'customer.html' : url.pathname.slice(1);
        if (!FILES.has(f)) return send(404, { error: 'ページがありません' });
        res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': f.endsWith('.woff2') ? 'max-age=604800' : 'no-cache' }); return res.end(fs.readFileSync(path.join(PUB, f)));
      }
      const token = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1], user = auth.user(token), ip = config.trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress;
      let route, p; for (const r of routes) { if (r.method !== req.method) continue; const m = r.re.exec(url.pathname); if (m) { route = r; p = Object.fromEntries(Object.entries(m.groups || {}).map(([k, v]) => { try { return [k, decodeURIComponent(v)]; } catch { throw new Bad(400, 'アドレスが正しくありません'); } })); break; } }
      need(route, '見つかりません', 404);
      if (route.role) { need(user, 'ログインしてください', 401); need(route.role.includes(user.role), 'この操作の権限がありません', 403); }
      let body = {};
      if (req.method !== 'GET') {
        need(req.headers['x-requested-with'] === 'shindan', '画面から操作してください', 403); // 他サイトからの送信を防ぐ
        const parts = []; let size = 0; for await (const c of req) { size += c.length; if (size > 2e6) throw new Bad(413, 'データが大きすぎます'); parts.push(c); }
        if (size) { try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new Bad(400, 'データの形が正しくありません'); } need(body && typeof body === 'object' && !Array.isArray(body), 'データの形が正しくありません'); }
      }
      const out = await route.fn({ p, body, user, query: Object.fromEntries(url.searchParams), res, ip, token, host: req.headers.host });
      if (out !== null) send(200, out);
    } catch (e) {
      if (e instanceof Bad) return send(e.status, { error: e.message });
      console.error(new Date().toISOString(), req.method, url.pathname, e); send(500, { error: 'サーバーでエラーが起きました。もう一度お試しください' });
    }
  });
  return { server, rules, addUser, createCase, cleanInput, today, audit };
};
