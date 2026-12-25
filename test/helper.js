'use strict';
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { open } = require('../src/db'), quiet = process.removeAllListeners('warning');
const installed = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../seed/installed-now.json'))), master = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../seed/machine-data.json')));
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));

// 号機カルテの代わり。mode を変えて、止まっているとき・断られたときを試す
async function fakeKarte() {
  const k = { mode: 'ok', events: new Map(), posts: 0, voided: new Set(), installed: installed() };
  const s = http.createServer(async (q, r) => {
    const send = (c, b) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(b)); };
    if (k.mode === 'down') return q.socket.destroy(); if (k.mode === '500') return send(500, { error: 'x' }); if (q.headers.authorization !== 'Bearer tok') return send(401, { error: 'no' });
    if (q.url.endsWith('/installed')) return send(200, k.installed); if (q.url.endsWith('/master')) return send(200, master());
    if (q.method === 'GET') { const id = decodeURIComponent(q.url.split('/').pop()); return k.events.has(id) ? send(200, { id: 'E1', voided: k.voided.has(id), voidReason: '入力まちがい' }) : send(404, { error: 'ない' }); }
    k.posts++; let t = ''; for await (const c of q) t += c; const b = JSON.parse(t); if (k.mode === 'reject') return send(409, { error: '今の型番と違います' });
    if (b.site != null && !master().sites.some(x => x.code === b.site)) return send(400, { error: '拠点を選んでください' });
    const again = k.events.has(b.externalId); if (!again) { k.events.set(b.externalId, b); for (const c of b.changes) Object.assign(k.installed.machines.find(m => m.serial === b.serial).installed.find(p => p.position === c.position), { partNo: c.to, status: 'confirmed' }); }
    if (k.mode === 'lost') return q.socket.destroy(); send(again ? 200 : 201, { id: 'E1' });
  });
  k.url = await listen(s); k.close = () => { s.closeAllConnections(); s.close(); }; return k;
}
async function start({ demo = true, aiSend = null, limit = 50 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shindan-t-')), db = open(path.join(dir, 't.db')), clock = { add: 0 }, now = () => new Date(Date.now() + clock.add).toISOString();
  const k = await fakeKarte(), auth = require('../src/auth')(db), docs = require('../src/docs')(db), karte = require('../src/karte')(db, { url: k.url, token: 'tok', now, ttl: 0 });
  const app = require('../src/app')({ db, karte, auth, docs, config: { now, demo, setupCode: 'code123', backupDir: path.join(dir, 'b'), aiModel: aiSend ? 'test-model' : null, aiSend, aiDailyLimit: limit, karteLink: k.url, supportPhone: '' } });
  require('../seed/init')({ db, app, karte, docs, auth, now, demo }); const url = await listen(app.server);
  const client = () => { let cookie = ''; return async (method, p, body, headers = { 'x-requested-with': 'shindan' }) => { const r = await fetch(url + '/api' + p, { method, headers: { cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }); const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; const t = await r.text(); let j; try { j = JSON.parse(t); } catch {} return { s: r.status, b: j, t }; }; };
  const as = async login => { const c = client(); const r = await c('POST', '/login', { login, password: 'demo-pass-2027' }); if (r.s !== 200) throw new Error(r.t); return c; };
  return { url, db, k, karte, docs, app, clock, client, as, dir, stop() { app.server.closeAllConnections(); app.server.close(); k.close(); db.close(); fs.rmSync(dir, { recursive: true }); } };
}
module.exports = { start, installed, master };
