'use strict';
// 号機カルテとの接続。機械・現在の部品・在庫の正本は号機カルテ側にある。ここでは最後に読んだ内容だけを控える。
module.exports = (db, { url, token, now, fetch = globalThis.fetch, ttl = 20000 }) => {
  let mem = null, tried = 0, busy = null, status = { ok: false, error: 'まだ接続していません', at: null };
  const call = async (path, opt = {}) => fetch(url + path, { ...opt, signal: AbortSignal.timeout(4000), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } });

  function shape(installed, master) {
    if (installed?.schemaVersion !== 1 || master?.schemaVersion !== 1 || !Array.isArray(installed.machines) || !Array.isArray(master.parts) || !Array.isArray(master.inventory)) throw new Error('号機カルテのデータ形式が合いません');
    // 診断の対象はレーザー加工機。切断ヘッドのないロール機は扱わない
    const targets = installed.machines.filter(m => m.installed.some(p => p.position === 'HEAD')), stock = {};
    for (const p of master.parts) stock[p.partNo] = { name: p.name, category: p.category, siteA: 0, siteB: 0, leadDays: p.leadDays, discontinued: !!p.discontinued, successor: p.successor || null };
    for (const i of master.inventory) if (stock[i.partNo]) stock[i.partNo][i.site === 'SITE-A' ? 'siteA' : 'siteB'] += Math.max(0, i.onHand - (i.reserved || 0));
    return {
      asOf: installed.asOf, linked: !!master.zhizhu?.linked, sites: (master.sites || []).map(s => ({ code: s.code, name: s.name })), positions: master.positions.map(p => ({ code: p.code, name: p.name, category: p.category })), stock,
      machines: targets.map(m => ({
        id: m.serial, model: m.model, power: m.currentPower || m.power, options: m.options || {}, shipped: m.shippedOn, customer: m.customer, area: m.area,
        parts: Object.fromEntries(m.installed.map(p => [p.position, { pn: p.partNo, name: p.partName || p.positionName, position: p.positionName, qty: p.qty, since: p.installedOn, shippedPn: p.shippedPartNo, status: p.status }])),
        events: (master.events || []).filter(e => e.serial === m.serial && e.type !== 'ship').map(e => ({ date: e.date, title: e.title, note: e.note }))
      }))
    };
  }
  function save(installed, master, at) { const data = shape(installed, master); db.run('INSERT INTO cache VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body, at=excluded.at', 'karte', JSON.stringify(data), at); mem = data; return data; }
  // 拠点のコードは号機カルテのものを使う。控えに拠点がないときは、この仮の名前で補う
  const SITES = [{ code: 'SITE-A', name: '拠点A' }, { code: 'SITE-B', name: '拠点B' }];
  const cached = () => { if (!mem) { const c = db.get('SELECT body FROM cache WHERE key=?', 'karte'); mem = c ? JSON.parse(c.body) : { asOf: null, positions: [], stock: {}, machines: [] }; if (!mem.sites?.length) mem.sites = SITES; } return mem; };

  async function refresh() {
    tried = Date.now();
    try {
      const rs = await Promise.all([call('/api/v1/installed'), call('/api/v1/master')]);
      for (const r of rs) if (!r.ok) throw new Error(r.status === 401 ? '号機カルテの接続トークンが違います' : `号機カルテが ${r.status} を返しました`);
      const [i, m] = await Promise.all(rs.map(r => r.json()));
      const at = now(); save(i, m, at); status = { ok: true, error: '', at };
    } catch (e) { status = { ok: false, error: /形式|トークン|返しました/.test(e.message) ? e.message : '号機カルテに接続できません', at: db.get('SELECT at FROM cache WHERE key=?', 'karte')?.at || null }; }
  }
  async function data(force) {
    if (force || Date.now() - tried > ttl) { busy ??= refresh().finally(() => { busy = null; }); await busy; }
    return cached();
  }

  // 部品交換の書き戻し。相手が止まっていれば控えておき、あとで送る。externalId で二重登録を防ぐ
  let flushing = null;
  async function flush() {
    if (flushing) return flushing;
    return flushing = (async () => {
      let changed = 0;
      for (const o of db.all("SELECT * FROM outbox WHERE state='pending' ORDER BY at, external_id")) {
        try {
          const r = await call('/api/v1/events', { method: 'POST', body: o.payload }), b = await r.json().catch(() => ({}));
          db.tx(() => {
            // 送っている間に取り消された分も、相手が受け付けたなら「登録済み」を正とする
            if (r.ok) { db.run("UPDATE outbox SET state='sent', error='', attempts=attempts+1, remote_id=? WHERE external_id=?", String(b.id ?? ''), o.external_id); note(o, `部品交換を号機カルテに登録しました（${b.id ?? o.external_id}）`); }
            else if ([400, 404, 409, 422].includes(r.status)) { db.run("UPDATE outbox SET state='rejected', error=?, attempts=attempts+1 WHERE external_id=?", String(b.error || `受け付けられませんでした（${r.status}）`).slice(0, 300), o.external_id); note(o, `号機カルテが部品交換を受け付けませんでした：${b.error || r.status}`); }
            else throw new Error(`号機カルテが ${r.status} を返しました`);
          });
          changed++;
        } catch (e) { db.run('UPDATE outbox SET attempts=attempts+1, error=? WHERE external_id=?', /返しました/.test(e.message) ? e.message : '号機カルテに接続できません', o.external_id); break; }
      }
      if (changed) { tried = 0; }
      return changed;
    })().finally(() => { flushing = null; });
  }
  const note = (o, body) => db.run('INSERT INTO case_events(case_id,at,who,type,body) VALUES(?,?,?,?,?)', o.case_id, now(), '号機カルテ連携', 'part', body);
  // 号機カルテ側で登録が取り消されていないかを確かめる
  async function checkVoided(externalId) {
    try { const r = await call('/api/v1/events/' + encodeURIComponent(externalId)); if (!r.ok) return null; const b = await r.json(); return b.voided ? { reason: String(b.voidReason || '') } : null; } catch { return null; }
  }
  return { data, checkVoided, flush, save, cached, status: () => ({ ...status, url }) };
};
