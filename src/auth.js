'use strict';
const c = require('crypto');
const hash = t => c.createHash('sha256').update(t).digest('hex');
const HOURS = 12;

function hashPassword(p) { const salt = c.randomBytes(16); return `${salt.toString('hex')}:${c.scryptSync(p, salt, 64).toString('hex')}`; }
function checkPassword(p, stored) { const [s, h] = stored.split(':'); return c.timingSafeEqual(c.scryptSync(p, Buffer.from(s, 'hex'), 64), Buffer.from(h, 'hex')); }
const DUMMY = hashPassword(c.randomBytes(8).toString('hex'));

module.exports = db => {
  const fails = new Map();
  const locked = k => { const f = fails.get(k); return f && f.n >= 5 && Date.now() < f.until; };
  function session(u) {
    const token = c.randomBytes(32).toString('base64url');
    db.run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
    db.run('INSERT INTO sessions VALUES(?,?,?)', hash(token), u.id, new Date(Date.now() + HOURS * 36e5).toISOString());
    return { token, maxAge: HOURS * 3600, user: { id: u.id, name: u.name, role: u.role, login: u.login } };
  }
  return {
    hashPassword,
    login(login, password, ip) {
      const key = `${ip}|${login}`;
      if (locked(key)) return { error: '続けて失敗したため、5分間ログインできません。', status: 429 };
      const u = db.get('SELECT * FROM users WHERE login=? AND active=1', login);
      const ok = checkPassword(password, u ? u.pass : DUMMY) && !!u; // いない人でも同じ時間をかける
      if (!ok) {
        const f = fails.get(key); fails.set(key, { n: (f && Date.now() < f.until ? f.n : 0) + 1, until: Date.now() + 3e5 });
        if (fails.size > 5000) fails.clear();
        return { error: 'ログイン名かパスワードが違います。', status: 401 };
      }
      fails.delete(key);
      return session(u);
    },
    // 試用版だけで使う。パスワードを確かめずに管理者で入る
    demoLogin() { const u = db.get("SELECT * FROM users WHERE role='admin' AND active=1 ORDER BY id"); return u && session(u); },
    user(token) {
      return token ? db.get('SELECT u.id,u.name,u.role,u.login FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>? AND u.active=1', hash(token), new Date().toISOString()) : null;
    },
    logout(token) { if (token) db.run('DELETE FROM sessions WHERE token=?', hash(token)); },
    dropSessions(id) { db.run('DELETE FROM sessions WHERE user_id=?', id); }
  };
};
