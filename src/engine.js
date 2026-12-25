// 診断エンジン。入力が同じなら結果は必ず同じ。画面にも通信にも依存しない。
(function (root) {
  const LEVELS = { 1: 'お客様で対応', 2: 'リモート対応', 3: '訪問対応' };
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

  function sources(input, R) {
    if (input.mode === 'alarm') {
      const a = R.alarms.find(x => x.code === input.alarm);
      return a ? [{ ...a, label: `アラーム ${a.code}`, rule: `R-${a.code}` }] : [];
    }
    return R.symptoms.filter(s => (input.symptoms || []).includes(s.id))
      .map(s => ({ ...s, label: `「${s.label}」`, rule: `R-${s.id}` }));
  }

  function diagnose(input, R, machine, today, records) {
    const danger = R.dangers.filter(d => (input.dangers || []).includes(d.id));
    // 1. 安全が最優先。危険があれば候補も手順も返さない
    if (danger.length) return { status: 'stop', danger, checks: [], candidates: [], dropped: [], reasons: [] };

    const src = sources(input, R);
    if (!src.length) return { status: 'empty', checks: [], candidates: [], dropped: [], reasons: [] };

    // 2. 対応表の点数に、確認結果の加点・減点を足す
    const score = {}, evidence = {}, checkIds = [];
    let floor = 1; const reasons = [];
    const raise = (n, text) => { if (n > 1) reasons.push({ level: n, text }); floor = Math.max(floor, n); };
    const add = (id, n, text) => {
      if (!(id in score)) return;
      score[id] += n; evidence[id].push({ n, text });
    };
    for (const s of src) {
      for (const [id, n] of Object.entries(s.cand)) {
        if (!(id in score)) { score[id] = 0; evidence[id] = []; }
        add(id, n, `${s.label}の対応表`);
      }
      for (const c of s.checks) if (!checkIds.includes(c)) checkIds.push(c);
      if (s.min) raise(s.min, `${s.label}は担当者の確認が必要`);
    }
    const answers = input.answers || {};
    for (const c of checkIds) {
      const o = R.checks[c].options.find(x => x.id === answers[c]);
      if (!o) continue;
      const text = `${R.checks[c].q}：${o.label}`;
      for (const [id, n] of Object.entries(o.add)) add(id, n, text);
      if (o.min) raise(o.min, text);
    }

    const order = Object.keys(R.causes);
    const all = Object.keys(score).map(id => ({ id, ...R.causes[id], score: score[id], evidence: evidence[id] }))
      .sort((a, b) => b.score - a.score || order.indexOf(a.id) - order.indexOf(b.id));
    const candidates = all.filter(c => c.score > 0).slice(0, 3);
    const dropped = all.filter(c => !candidates.includes(c));

    // 3. 対応レベル。上がることはあっても、確認なしに下がることはない
    const best = candidates[0];
    if (!best) {
      return { status: 'unknown', level: 2, levelName: LEVELS[2], checks: checkIds, candidates, dropped,
        reasons: [{ level: 2, text: '当てはまる原因が対応表にないため、担当者が確認' }], recurrence: null };
    }
    let level = best.level;
    if (level === 1 && !R.approvedL1.includes(best.id)) raise(2, 'お客様への案内が承認されていない項目');
    let recurrence = null;
    if (machine) {
      const hits = (records || []).filter(h => h.machine === machine.id && h.actual === best.id &&
        days(h.date, today) >= 0 && days(h.date, today) <= R.recurDays);
      if (hits.length >= R.recurCount) {
        recurrence = { count: hits.length, days: R.recurDays, dates: hits.map(h => h.date) };
        raise(2, `この号機は${R.recurDays}日以内に同じ原因が${hits.length}回。別の原因が隠れている可能性`);
      }
      const open = best.parts.map(p => machine.parts[p]).filter(p => p && p.status !== 'confirmed');
      if (open.length) raise(2, `この号機の${open.map(p => p.position).join('・')}は型番が未確認。写真などで確認してから部品を手配`);
    }
    reasons.unshift({ level: best.level, text: `最有力「${best.name}」の標準対応` });
    level = Math.max(level, floor);
    return { status: 'ok', level, levelName: LEVELS[level], checks: checkIds, candidates, dropped, reasons, recurrence,
      unanswered: checkIds.filter(c => !answers[c]) };
  }

  // 号機に実際に付いている型番と、引き当てを除いた在庫
  function partsFor(cause, machine, stock) {
    if (!cause || !machine) return [];
    return cause.parts.map(pos => {
      const p = machine.parts[pos];
      if (!p) return null;
      if (p.status !== 'confirmed') return { ...p, pos, unverified: true, free: null };
      const s = stock[p.pn] || { siteA: 0, siteB: 0, leadDays: null }, n = s.successor && stock[s.successor]; // 在庫表にない型番は在庫0として扱う
      return { ...p, pos, siteA: s.siteA, siteB: s.siteB, free: s.siteA + s.siteB, enough: s.siteA + s.siteB >= p.qty, leadDays: s.leadDays,
        discontinued: s.discontinued, changed: p.pn !== p.shippedPn,
        successor: n ? { pn: s.successor, name: n.name, siteA: n.siteA, siteB: n.siteB, free: n.siteA + n.siteB } : null };
    }).filter(Boolean);
  }

  // お客様に見せてよい内容だけを返す。社内情報は画面で隠すのではなく、ここで落とす
  function customerView(r, isSafeText = () => true) {
    if (r.status === 'stop') return { status: 'stop', danger: r.danger, checks: [] };
    if (r.status !== 'ok' && r.status !== 'unknown') return { status: r.status, checks: [] };
    const c = r.candidates[0];
    // 手順に危ない言葉が混じっていたら、レベル1でも見せずに担当者へ回す
    if (r.level === 1 && c && ![c.name, c.why, ...c.steps].every(isSafeText)) r = { ...r, level: 2, levelName: LEVELS[2] };
    return { status: r.status, level: r.level, levelName: r.levelName, checks: r.checks,
      cause: r.level === 1 && c ? { id: c.id, name: c.name, why: c.why, steps: c.steps, ref: c.ref, min: c.min, zone: c.zone } : null };
  }

  const api = { diagnose, partsFor, customerView, LEVELS, days };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ENGINE = api;
})(typeof self !== 'undefined' ? self : this);
