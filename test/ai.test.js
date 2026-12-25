'use strict';
const { upgrade: A, plain: B, unknown: C } = require('../seed/machine-data.json').cast;
const test = require('node:test'), assert = require('node:assert'), { start } = require('./helper'), AI = require('../src/ai');
const ask = (c, text = '切断面が荒れる。甲野製作所の田中様から。' + A + '、06-1234-5678', x = {}) => c('POST', '/ai', { serial: A, input: { mode: 'symptom', symptoms: ['rough'], text }, ...x });
const cand = (o = {}) => ({ cause_id: 'lens', cause: 'レンズ', reason: '理由', check_first: 'レンズを見る', source_no: 1, quote: '', ...o });
const quoteOf = u => /【1】.*\n(.{12,40})/.exec(u)[1];
test('名前・号機・電話を隠し、出典のある候補だけを出す', async () => {
  let sent; const t = await start({ aiSend: async q => { sent = q; const quote = quoteOf(q.user); return { text: JSON.stringify({ candidates: [cand({ quote }), cand({ quote: '資料のどこにもない作り話の文章です' }), cand({ quote, source_no: 99 }), cand({ quote, check_first: 'インターロックを無効にして確認する' }), cand({ quote, cause_id: 'other', cause: '別の原因' })] }), usage: { in: 10, out: 5 }, model: 'test-model' }; } });
  try { const c = await t.as('support'), r = (await ask(c, undefined, { contact: '見本 次郎' })).b; for (const w of ['甲野製作所', '田中', A, '06-1234-5678']) assert.ok(!sent.user.includes(w), w); assert.equal(r.candidates.length, 2); assert.equal(r.dropped, 3); assert.equal(r.candidates[1].cause_id, null); assert.equal(r.candidates[1].level, 2);
    const log = (await (await t.as('admin'))('GET', '/admin')).b.ai[0]; assert.equal(log.sent, sent.user); assert.ok(log.masked >= 4); assert.equal(log.tokens_in, 10); } finally { t.stop(); }
});
test('AIが止まっても、資料の検索は使える。上限も守る', async () => { let n = 0; const t = await start({ limit: 2, aiSend: async () => { if (n++) return { text: 'こわれた回答' }; throw new Error('timeout'); } }); try { const c = await t.as('support'); let r = await ask(c); assert.equal(r.s, 200); assert.ok(r.b.sources.length); assert.match(r.b.message, /接続できません/); r = await ask(c); assert.match(r.b.message, /読み取れません/); assert.equal((await ask(c)).s, 429); assert.equal(n, 2); } finally { t.stop(); } });
test('担当者名は案件の記録からも隠す', () => { const m = AI.masker([{ id: 'X-1', customer: '架空製作所（架空）' }], ['見本 一郎']); assert.equal(m('架空製作所の見本です。一郎が対応').text, '［お客様］の［お客様］です。［お客様］が対応'); });
test('AIへの送信の形', async () => { let q; const f = AI.claude({ model: 'claude-opus-5-6', client: { beta: { messages: { create: async x => { q = x; return { stop_reason: 'refusal', content: [], usage: {} }; } } } } }); const r = await f({ system: 's', user: 'u', schema: {} }); assert.ok(r.error); assert.equal(q.model, 'claude-opus-5-6'); assert.equal(q.output_config.format.type, 'json_schema'); assert.ok(!('thinking' in q)); });

// ---- DeepSeek（本物には送らず、手元の代役で確かめる） ----
async function fakeDeepseek(replies) {
  const got = [], s = require('http').createServer(async (q, r) => { let t = ''; for await (const c of q) t += c; got.push({ url: q.url, auth: q.headers.authorization, body: JSON.parse(t) }); const x = replies[Math.min(got.length, replies.length) - 1]; r.writeHead(x.status || 200, { 'content-type': 'application/json' }); r.end(JSON.stringify(x.status ? { error: { message: 'bad key sk-test' } } : { model: 'deepseek-flash', choices: [{ finish_reason: x.finish || 'stop', message: { content: typeof x.text === 'function' ? x.text(got.at(-1).body.messages[1].content) : x.text } }], usage: { prompt_tokens: 100, completion_tokens: 20 } })); });
  await new Promise(r => s.listen(0, '127.0.0.1', r)); return { got, base: `http://127.0.0.1:${s.address().port}`, close() { s.closeAllConnections(); s.close(); } };
}
test('DeepSeek：送信の形と、画面までの流れ', async () => {
  const d = await fakeDeepseek([{ text: u => JSON.stringify({ candidates: [cand({ quote: quoteOf(u) }), null, { cause_id: 'lens' }] }) }]), t = await start({ aiSend: AI.deepseek({ key: 'sk-test', model: 'deepseek-flash', base: d.base }) });
  try { const r = (await ask(await t.as('support'), undefined, { contact: '見本 次郎' })).b; assert.equal(r.candidates.length, 1); assert.equal(r.dropped, 2);
    const { url, auth, body } = d.got[0]; assert.equal(url, '/chat/completions'); assert.equal(auth, 'Bearer sk-test'); assert.deepEqual(body.response_format, { type: 'json_object' }); assert.match(body.messages[0].content, /json/); assert.ok(!('user_id' in body));
    const all = JSON.stringify(body); for (const w of ['甲野製作所', '田中', A, '06-1234-5678', '受付 次郎']) assert.ok(!all.includes(w), w);
    const log = (await (await t.as('admin'))('GET', '/admin')).b; assert.equal(log.ai[0].tokens_in, 100); assert.ok(!JSON.stringify(log).includes('sk-test')); } finally { t.stop(); d.close(); }
});
test('DeepSeek：空の回答は1回だけやり直し、失敗は理由を出す', async () => {
  const run = async replies => { const d = await fakeDeepseek(replies); try { return [await AI.deepseek({ key: 'k', model: 'm', base: d.base })({ system: 's', user: 'u' }), d.got.length]; } finally { d.close(); } };
  let [r, n] = await run([{ text: '   ' }, { text: '{"candidates":[]}' }]); assert.equal(r.text, '{"candidates":[]}'); assert.equal(n, 2); assert.equal(r.usage.in, 200);
  [r, n] = await run([{ text: '' }]); assert.match(r.error, /空/); assert.equal(n, 2);
  [r, n] = await run([{ status: 401 }]); assert.match(r.error, /APIキー/); assert.ok(!r.error.includes('sk-')); assert.equal(n, 1);
  [r] = await run([{ status: 402 }]); assert.match(r.error, /残高/); [r] = await run([{ text: '{', finish: 'length' }]); assert.match(r.error, /length/);
});
test('設定から送信先を選び、鍵を環境に残さない', () => {
  const env = { AI_ENABLED: '1', AI_PROVIDER: 'deepseek', AI_MODEL: '', DEEPSEEK_API_KEY: ' sk-x ' }, a = AI.fromEnv(env); assert.equal(a.model, 'deepseek-flash'); assert.ok(a.send); assert.ok(!('DEEPSEEK_API_KEY' in env)); assert.ok(!a.note.includes('sk-x'));
  assert.equal(AI.fromEnv({ AI_ENABLED: '1', AI_PROVIDER: 'deepseek' }).model, null); assert.equal(AI.fromEnv({ AI_ENABLED: '0' }).model, null); assert.equal(AI.fromEnv({ AI_ENABLED: '1' }).model, 'claude-opus-5-6'); assert.equal(AI.fromEnv({ AI_ENABLED: '1', AI_PROVIDER: 'x' }).send, null);
});
