'use strict';
// 資料の分割と検索。日本語は3文字ずつに分けて探す
function split(body) {
  const out = []; let head = '', buf = [];
  const flush = () => { const t = buf.join('\n').trim(); buf = []; if (!t) return; for (let i = 0; i < t.length; i += 700) out.push({ heading: head, body: t.slice(i, i + 800) }); };
  for (const line of body.replace(/\r/g, '').split('\n')) { const m = line.match(/^#{1,4}\s+(.+)/); if (m) { flush(); head = m[1].trim(); } else { buf.push(line); if (!line.trim() && buf.join('\n').length > 500) flush(); } }
  flush(); return out;
}
module.exports = db => ({
  save(d) {
    return db.tx(() => {
      let id = d.id;
      if (id) { db.run('UPDATE docs SET title=?,kind=?,body=?,author=?,updated_at=? WHERE id=?', d.title, d.kind, d.body, d.author, d.at, id); db.run('DELETE FROM chunks WHERE doc_id=?', id); }
      else id = Number(db.run('INSERT INTO docs(title,kind,body,author,updated_at) VALUES(?,?,?,?,?)', d.title, d.kind, d.body, d.author, d.at).lastInsertRowid);
      for (const c of split(d.body)) db.run('INSERT INTO chunks(doc_id,heading,body) VALUES(?,?,?)', id, c.heading, c.body);
      return id;
    });
  },
  remove(id) { db.tx(() => { db.run('DELETE FROM chunks WHERE doc_id=?', id); db.run('DELETE FROM docs WHERE id=?', id); }); },
  search(q, limit = 8) {
    const grams = new Set();
    for (const w of String(q).normalize('NFKC').split(/[\s、。・,.!?！？「」()（）:：/]+/)) for (let i = 0; i + 3 <= w.length && grams.size < 60; i++) grams.add(w.slice(i, i + 3));
    if (!grams.size) { const w = String(q).trim().replace(/[%_\\]/g, ''); return w ? db.all("SELECT c.id,c.heading,c.body,d.id doc_id,d.title,d.kind FROM chunks c JOIN docs d ON d.id=c.doc_id WHERE c.body LIKE ? OR c.heading LIKE ? LIMIT ?", `%${w}%`, `%${w}%`, limit) : []; }
    const hits = db.all('SELECT c.id,c.heading,c.body,d.id doc_id,d.title,d.kind,bm25(chunks_fts,2,1) score FROM chunks_fts f JOIN chunks c ON c.id=f.rowid JOIN docs d ON d.id=c.doc_id WHERE chunks_fts MATCH ? ORDER BY score LIMIT ?', [...grams].map(g => `"${g.replace(/"/g, '""')}"`).join(' OR '), limit);
    // 数文字だけ偶然重なった資料は出さない（点数は小さいほど近い。いちばん近いものの4割に届かなければ外す）
    return hits.filter(h => h.score <= hits[0].score * 0.4).map(({ score, ...h }) => h);
  },
  split
});
