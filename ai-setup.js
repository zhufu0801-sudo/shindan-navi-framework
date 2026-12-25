'use strict';
// DeepSeek の鍵を .env に入れ、架空の例で1回だけ本当に呼び出して確かめる。画面の案内は中国語
// 鍵は画面にも結果のファイルにも出さない。--test なら、今の .env のまま確認だけする
const fs = require('fs'), path = require('path');
process.removeAllListeners('warning'); process.on('warning', w => { if (w.name !== 'ExperimentalWarning') console.warn(w); });
const envFile = path.join(__dirname, '.env'), resultFile = path.join(__dirname, 'data', 'ai-test.txt');

function askKey(q) {
  return new Promise((ok, no) => {
    const i = process.stdin; process.stdout.write(q); let s = '';
    if (!i.isTTY) { i.setEncoding('utf8').on('data', d => { s += d; }).on('end', () => ok(s.trim())); return; }
    i.setRawMode(true); i.setEncoding('utf8'); i.resume();
    const end = f => { i.setRawMode(false); i.pause(); i.off('data', on); process.stdout.write('\n'); f(); };
    const on = d => { for (const c of d.replace(/\x1b\[[0-9;]*[~A-Za-z]/g, '')) { if (c === '\x03') return end(() => no(new Error('已取消'))); if (c === '\r' || c === '\n') { if (s.trim()) return end(() => ok(s.trim())); } else if (c === '\b' || c === '\x7f') { if (s) { s = s.slice(0, -1); process.stdout.write('\b \b'); } } else if (c >= ' ') { s += c; process.stdout.write('*'); } } };
    i.on('data', on);
  });
}
function saveEnv(set) {
  let t = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8').replace(/\r\n/g, '\n') : '';
  for (const [k, v] of Object.entries(set)) { const re = new RegExp(`^[ \\t]*#?[ \\t]*${k}=.*$`, 'm'), line = `${k}=${v}`; t = re.test(t) ? t.replace(re, () => line) : `${t}${t && !t.endsWith('\n') ? '\n' : ''}${line}\n`; }
  fs.writeFileSync(envFile, t, { mode: 0o600 });
}
async function tryOnce() {
  const AI = require('./src/ai'), { open } = require('./src/db'), R = require('./seed/rules'), { machines } = require('./seed/installed-now.json');
  process.loadEnvFile(envFile); const ai = AI.fromEnv(process.env); if (!ai.send) return { ok: false, text: `AI 没有打开：${ai.note}` };
  const db = open(':memory:'), docs = require('./src/docs')(db); for (const d of require('./seed/docs')) docs.save({ ...d, author: '', at: '' });
  const text = '切断面が荒れる。保護レンズがすぐ汚れる', t0 = Date.now(); let r;
  try { r = await AI.suggest({ text, sources: docs.search(text, 8), machines, people: [], model: 'FL', R, send: ai.send }); } catch (e) { return { ok: false, text: `连不上 AI：${e.cause?.code || e.name}。请检查网络后再试` }; } finally { db.close(); }
  const s = ((Date.now() - t0) / 1000).toFixed(1);
  if (r.error) return { ok: false, text: `${ai.note}：${/APIキー/.test(r.error) ? '密钥不对，请重新运行再粘贴一次' : /残高/.test(r.error) ? '账户余额不够，请先充值' : /混み合/.test(r.error) ? '对方现在很忙，过一会儿再试' : r.error}` };
  return { ok: r.candidates.length > 0, text: `${ai.note}　用时 ${s} 秒　输入 ${r.usage?.in}、输出 ${r.usage?.out} token　候选 ${r.candidates.length} 个，去掉 ${r.dropped} 个\n${r.candidates.map((c, i) => `${i + 1}. ${c.name}：${c.reason}\n   依据：${c.source.quote}`).join('\n') || 'AI 有回答，但没有能核对上原文的候选'}` };
}
async function main() {
  if (!process.argv.includes('--test')) {
    console.log('\n把 DeepSeek 的 API 密钥粘贴到这里（在窗口里点一下鼠标右键就能粘贴），再按回车。');
    console.log('密钥只保存在这台电脑的 .env 文件里，画面上只显示星号。\n');
    const key = await askKey('密钥：');
    if (!/^[\x21-\x7e]{16,200}$/.test(key) || /["'#]/.test(key)) throw new Error('这不像是密钥（应该是 sk- 开头的一串英文和数字）。没有保存，请重新运行');
    saveEnv({ AI_ENABLED: '1', AI_PROVIDER: 'deepseek', AI_MODEL: '', DEEPSEEK_API_KEY: key }); console.log('已保存。正在用虚构的例子真实调用一次，请等一下……\n');
  }
  const r = await tryOnce(), out = `${r.ok ? '成功' : '没有成功'}：${r.text}`;
  fs.mkdirSync(path.dirname(resultFile), { recursive: true }); fs.writeFileSync(resultFile, `${new Date().toISOString()}\n${out}\n`); console.log(out); process.exitCode = r.ok ? 0 : 2;
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
