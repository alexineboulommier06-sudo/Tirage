'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const { db } = require('./db');
const { EFFECTS, CATEGORY_LABELS, TABLE_RULES } = require('./effects');
const { parisDay, formatDateFr, formatTimeFr, isValidDay } = require('./time');
const sec = require('./security');

const PORT = Number(process.env.PORT) || 3000;
const PLAYER_COOKIE = 'nac_joueur';
const ADMIN_COOKIE = 'nac_mj';
const PLAYER_SESSION_DAYS = 365;
const ADMIN_SESSION_DAYS = 14;
const MAX_NAME = 40;

// ---------------------------------------------------------------------------
// Premier compte MJ : créé au démarrage depuis les variables d'environnement
// ADMIN_USERNAME / ADMIN_PASSWORD, uniquement s'il n'existe encore aucun compte.
// ---------------------------------------------------------------------------
(function bootstrapAdmin() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM admins').get().n;
  if (count > 0) return;
  const u = (process.env.ADMIN_USERNAME || '').trim();
  const p = process.env.ADMIN_PASSWORD || '';
  if (u && p.length >= 10) {
    db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
      .run(u, sec.hashPassword(p), new Date().toISOString());
    console.log(`[mj] Compte maître du jeu « ${u} » créé.`);
  } else {
    console.warn('[mj] Aucun compte MJ. Définis ADMIN_USERNAME et ADMIN_PASSWORD (10 caractères minimum) ' +
      'puis redémarre, ou lance : npm run create-admin');
  }
})();

// ---------------------------------------------------------------------------
// Requêtes préparées
// ---------------------------------------------------------------------------
const q = {
  sessionGet: db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND kind = ? AND expires_at > ?'),
  sessionAdd: db.prepare('INSERT INTO sessions (token_hash, kind, subject_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'),
  sessionDel: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  sessionDelSubject: db.prepare('DELETE FROM sessions WHERE kind = ? AND subject_id = ?'),
  sessionPurge: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),

  adminByName: db.prepare('SELECT * FROM admins WHERE username = ?'),
  adminById: db.prepare('SELECT id, username FROM admins WHERE id = ?'),
  adminHashById: db.prepare('SELECT password_hash FROM admins WHERE id = ?'),
  adminSetPwd: db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?'),

  playerById: db.prepare('SELECT * FROM players WHERE id = ?'),
  playerByCode: db.prepare('SELECT * FROM players WHERE access_code = ?'),
  playerAll: db.prepare(`
    SELECT p.*, (SELECT COUNT(*) FROM draws d WHERE d.player_id = p.id) AS draw_count,
           (SELECT MAX(drawn_at) FROM draws d WHERE d.player_id = p.id) AS last_draw_at
    FROM players p ORDER BY p.active DESC, p.pseudo COLLATE NOCASE`),
  playerInsert: db.prepare('INSERT INTO players (access_code, pseudo, character_name, active, created_at) VALUES (?, ?, ?, 1, ?)'),
  playerSetNames: db.prepare('UPDATE players SET pseudo = ?, character_name = ? WHERE id = ?'),
  playerSetActive: db.prepare('UPDATE players SET active = ? WHERE id = ?'),
  playerSetCode: db.prepare('UPDATE players SET access_code = ? WHERE id = ?'),
  playerDelete: db.prepare('DELETE FROM players WHERE id = ?'),

  drawForDay: db.prepare('SELECT * FROM draws WHERE player_id = ? AND draw_day = ?'),
  drawInsert: db.prepare(`
    INSERT INTO draws (player_id, draw_day, drawn_at, effect_number, effect_name, effect_description,
                       effect_category, pseudo, character_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (player_id, draw_day) DO NOTHING`),
  drawsOfPlayer: db.prepare('SELECT * FROM draws WHERE player_id = ? ORDER BY drawn_at DESC LIMIT ?'),
  drawDelete: db.prepare('DELETE FROM draws WHERE id = ?'),
};

setInterval(() => q.sessionPurge.run(new Date().toISOString()), 6 * 3600 * 1000).unref();

// ---------------------------------------------------------------------------
// Utilitaires
// ---------------------------------------------------------------------------
function cleanName(v) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
}

function serializeDraw(d) {
  return {
    id: d.id,
    day: d.draw_day,
    drawnAt: d.drawn_at,
    date: formatDateFr(d.drawn_at),
    time: formatTimeFr(d.drawn_at),
    number: d.effect_number,
    name: d.effect_name,
    description: d.effect_description,
    category: d.effect_category,
    categoryLabel: CATEGORY_LABELS[d.effect_category] || d.effect_category,
    pseudo: d.pseudo,
    character: d.character_name,
    playerId: d.player_id,
  };
}

function serializePlayer(p) {
  return {
    id: p.id,
    pseudo: p.pseudo,
    character: p.character_name,
    active: Boolean(p.active),
    code: sec.formatAccessCode(p.access_code),
    createdAt: p.created_at,
    drawCount: p.draw_count ?? undefined,
    lastDrawAt: p.last_draw_at ?? null,
  };
}

function createSession(res, req, kind, subjectId) {
  const token = sec.newToken();
  const days = kind === 'admin' ? ADMIN_SESSION_DAYS : PLAYER_SESSION_DAYS;
  const now = new Date();
  const expires = new Date(now.getTime() + days * 86400_000);
  q.sessionAdd.run(sec.hashToken(token), kind, subjectId, now.toISOString(), expires.toISOString());
  res.cookie(kind === 'admin' ? ADMIN_COOKIE : PLAYER_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    path: '/',
    maxAge: days * 86400_000,
  });
}

function readSession(req, kind) {
  const cookies = sec.parseCookies(req.headers.cookie);
  const token = cookies[kind === 'admin' ? ADMIN_COOKIE : PLAYER_COOKIE];
  if (!token) return null;
  return q.sessionGet.get(sec.hashToken(token), kind, new Date().toISOString()) || null;
}

function clearSession(req, res, kind) {
  const name = kind === 'admin' ? ADMIN_COOKIE : PLAYER_COOKIE;
  const token = sec.parseCookies(req.headers.cookie)[name];
  if (token) q.sessionDel.run(sec.hashToken(token));
  res.clearCookie(name, { path: '/' });
}

function newUniqueCode() {
  for (let i = 0; i < 10; i++) {
    const c = sec.generateAccessCode();
    if (!q.playerByCode.get(c)) return c;
  }
  throw new Error('Impossible de générer un code unique.');
}

const loginLimiter = sec.createRateLimiter({ windowMs: 15 * 60_000, max: 10 });
const codeLimiter = sec.createRateLimiter({ windowMs: 15 * 60_000, max: 20 });

// ---------------------------------------------------------------------------
// Tirage : atomique, vérifié côté serveur.
// La transaction IMMEDIATE verrouille la base en écriture ; l'index unique
// (player_id, draw_day) empêche dans tous les cas un second enregistrement.
// ---------------------------------------------------------------------------
const performDraw = db.transaction((playerId, pseudo, character) => {
  const day = parisDay();
  const existing = q.drawForDay.get(playerId, day);
  if (existing) return { draw: existing, alreadyDrawn: true };

  q.playerSetNames.run(pseudo, character, playerId);

  const number = crypto.randomInt(1, EFFECTS.length + 1); // 1 à 120, équiprobable
  const effect = EFFECTS[number - 1];
  const info = q.drawInsert.run(
    playerId, day, new Date().toISOString(),
    effect.number, effect.name, effect.description, effect.category, pseudo, character,
  );
  const saved = q.drawForDay.get(playerId, day);
  return { draw: saved, alreadyDrawn: info.changes === 0 };
});

// ---------------------------------------------------------------------------
// Application
// ---------------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === undefined ? 1 : (Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY));

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  });
  next();
});

app.use(express.json({ limit: '20kb' }));

// Protection CSRF : les requêtes qui modifient des données doivent venir du site lui-même.
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) return res.status(403).json({ error: 'Requête refusée.' });
    } catch { return res.status(403).json({ error: 'Requête refusée.' }); }
  }
  if (req.method !== 'DELETE' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Format de requête invalide.' });
  }
  next();
});

// ---------------------------- Espace joueur --------------------------------

// Lien privé : /j/CODE → ouvre la session puis redirige vers l'accueil.
app.get('/j/:code', (req, res) => {
  const ip = req.ip;
  if (codeLimiter.isBlocked(ip)) return res.redirect('/?erreur=trop');
  const player = q.playerByCode.get(sec.normalizeAccessCode(req.params.code));
  if (!player || !player.active) {
    codeLimiter.fail(ip);
    return res.redirect('/?erreur=lien');
  }
  codeLimiter.reset(ip);
  clearSession(req, res, 'player');
  createSession(res, req, 'player', player.id);
  res.redirect('/');
});

app.post('/api/player/login', (req, res) => {
  const ip = req.ip;
  if (codeLimiter.isBlocked(ip)) {
    return res.status(429).json({ error: 'Trop de tentatives. Patiente un quart d’heure avant de réessayer.' });
  }
  const code = sec.normalizeAccessCode(req.body?.code);
  const player = code.length === 12 ? q.playerByCode.get(code) : null;
  if (!player || !player.active) {
    codeLimiter.fail(ip);
    return res.status(401).json({ error: 'Ce code joueur n’est pas reconnu. Vérifie-le auprès de ton maître du jeu.' });
  }
  codeLimiter.reset(ip);
  clearSession(req, res, 'player');
  createSession(res, req, 'player', player.id);
  res.json({ ok: true });
});

app.post('/api/player/logout', (req, res) => {
  clearSession(req, res, 'player');
  res.json({ ok: true });
});

function requirePlayer(req, res, next) {
  const s = readSession(req, 'player');
  const player = s && q.playerById.get(s.subject_id);
  if (!player || !player.active) {
    return res.status(401).json({ error: 'Ton accès n’est plus valide. Demande un nouveau lien à ton maître du jeu.', code: 'NO_SESSION' });
  }
  req.player = player;
  next();
}

app.get('/api/me', requirePlayer, (req, res) => {
  const p = req.player;
  const today = parisDay();
  const todayDraw = q.drawForDay.get(p.id, today);
  const history = q.drawsOfPlayer.all(p.id, 30).filter((d) => d.draw_day !== today);
  res.json({
    player: { pseudo: p.pseudo, character: p.character_name },
    today,
    todayDraw: todayDraw ? serializeDraw(todayDraw) : null,
    history: history.map(serializeDraw),
    rules: TABLE_RULES,
  });
});

app.post('/api/draw', requirePlayer, (req, res) => {
  const pseudo = cleanName(req.body?.pseudo);
  const character = cleanName(req.body?.character);
  if (!pseudo || !character) {
    return res.status(400).json({ error: 'Indique ton pseudo et le nom de ton personnage.' });
  }
  if (pseudo.length > MAX_NAME || character.length > MAX_NAME) {
    return res.status(400).json({ error: `Le pseudo et le nom du personnage font ${MAX_NAME} caractères maximum.` });
  }
  try {
    const result = performDraw.immediate(req.player.id, pseudo, character);
    res.status(result.alreadyDrawn ? 200 : 201).json({
      alreadyDrawn: result.alreadyDrawn,
      draw: serializeDraw(result.draw),
    });
  } catch (err) {
    console.error('[tirage]', err);
    res.status(500).json({ error: 'Le tirage n’a pas pu être enregistré. Réessaie dans un instant.' });
  }
});

// ---------------------------- Espace MJ ------------------------------------

app.post('/api/admin/login', (req, res) => {
  const ip = req.ip;
  if (loginLimiter.isBlocked(ip)) {
    return res.status(429).json({ error: 'Trop de tentatives. Patiente un quart d’heure avant de réessayer.' });
  }
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const admin = username ? q.adminByName.get(username) : null;
  const ok = sec.verifyPassword(password, admin ? admin.password_hash : sec.DUMMY_HASH);
  if (!admin || !ok) {
    loginLimiter.fail(ip);
    return res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
  }
  loginLimiter.reset(ip);
  clearSession(req, res, 'admin');
  createSession(res, req, 'admin', admin.id);
  res.json({ ok: true, username: admin.username });
});

app.post('/api/admin/logout', (req, res) => {
  clearSession(req, res, 'admin');
  res.json({ ok: true });
});

function requireAdmin(req, res, next) {
  const s = readSession(req, 'admin');
  const admin = s && q.adminById.get(s.subject_id);
  if (!admin) return res.status(401).json({ error: 'Connecte-toi pour accéder à l’espace MJ.', code: 'NO_SESSION' });
  req.admin = admin;
  next();
}

app.get('/api/admin/me', requireAdmin, (req, res) => {
  res.json({ username: req.admin.username, today: parisDay(), effectCount: EFFECTS.length });
});

app.post('/api/admin/password', requireAdmin, (req, res) => {
  const current = String(req.body?.current || '');
  const next = String(req.body?.next || '');
  const { password_hash } = q.adminHashById.get(req.admin.id);
  if (!sec.verifyPassword(current, password_hash)) {
    return res.status(400).json({ error: 'Le mot de passe actuel est incorrect.' });
  }
  if (next.length < 10) return res.status(400).json({ error: 'Le nouveau mot de passe doit faire au moins 10 caractères.' });
  q.adminSetPwd.run(sec.hashPassword(next), req.admin.id);
  q.sessionDelSubject.run('admin', req.admin.id);
  createSession(res, req, 'admin', req.admin.id);
  res.json({ ok: true });
});

// Joueurs
app.get('/api/admin/players', requireAdmin, (req, res) => {
  res.json({ players: q.playerAll.all().map(serializePlayer) });
});

app.post('/api/admin/players', requireAdmin, (req, res) => {
  const pseudo = cleanName(req.body?.pseudo);
  const character = cleanName(req.body?.character);
  if (!pseudo) return res.status(400).json({ error: 'Indique au moins le pseudo du joueur.' });
  if (pseudo.length > MAX_NAME || character.length > MAX_NAME) {
    return res.status(400).json({ error: `${MAX_NAME} caractères maximum par champ.` });
  }
  const info = q.playerInsert.run(newUniqueCode(), pseudo, character, new Date().toISOString());
  res.status(201).json({ player: serializePlayer(q.playerById.get(info.lastInsertRowid)) });
});

app.patch('/api/admin/players/:id', requireAdmin, (req, res) => {
  const player = q.playerById.get(Number(req.params.id));
  if (!player) return res.status(404).json({ error: 'Joueur introuvable.' });
  const b = req.body || {};
  if ('pseudo' in b || 'character' in b) {
    const pseudo = 'pseudo' in b ? cleanName(b.pseudo) : player.pseudo;
    const character = 'character' in b ? cleanName(b.character) : player.character_name;
    if (!pseudo) return res.status(400).json({ error: 'Le pseudo ne peut pas être vide.' });
    if (pseudo.length > MAX_NAME || character.length > MAX_NAME) {
      return res.status(400).json({ error: `${MAX_NAME} caractères maximum par champ.` });
    }
    q.playerSetNames.run(pseudo, character, player.id);
  }
  if ('active' in b) {
    q.playerSetActive.run(b.active ? 1 : 0, player.id);
    if (!b.active) q.sessionDelSubject.run('player', player.id);
  }
  res.json({ player: serializePlayer(q.playerById.get(player.id)) });
});

app.post('/api/admin/players/:id/regenerate', requireAdmin, (req, res) => {
  const player = q.playerById.get(Number(req.params.id));
  if (!player) return res.status(404).json({ error: 'Joueur introuvable.' });
  db.transaction(() => {
    q.playerSetCode.run(newUniqueCode(), player.id);
    q.sessionDelSubject.run('player', player.id); // l'ancien lien et les appareils connectés sont déconnectés
  })();
  res.json({ player: serializePlayer(q.playerById.get(player.id)) });
});

app.delete('/api/admin/players/:id', requireAdmin, (req, res) => {
  const player = q.playerById.get(Number(req.params.id));
  if (!player) return res.status(404).json({ error: 'Joueur introuvable.' });
  db.transaction(() => {
    q.sessionDelSubject.run('player', player.id);
    q.playerDelete.run(player.id); // ses tirages restent dans l'historique (copie du pseudo conservée)
  })();
  res.json({ ok: true });
});

// Historique
function buildDrawQuery(query) {
  const where = [];
  const params = [];
  if (query.player) {
    if (query.player === 'supprimes') where.push('player_id IS NULL');
    else { where.push('player_id = ?'); params.push(Number(query.player)); }
  }
  if (query.from) {
    if (!isValidDay(query.from)) throw new Error('Date de début invalide.');
    where.push('draw_day >= ?'); params.push(query.from);
  }
  if (query.to) {
    if (!isValidDay(query.to)) throw new Error('Date de fin invalide.');
    where.push('draw_day <= ?'); params.push(query.to);
  }
  const sql = `SELECT * FROM draws ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY drawn_at DESC LIMIT 10000`;
  return { sql, params };
}

app.get('/api/admin/draws', requireAdmin, (req, res) => {
  let built;
  try { built = buildDrawQuery(req.query); } catch (e) { return res.status(400).json({ error: e.message }); }
  const rows = db.prepare(built.sql).all(...built.params);
  res.json({ today: parisDay(), draws: rows.map(serializeDraw) });
});

app.delete('/api/admin/draws/:id', requireAdmin, (req, res) => {
  const info = q.drawDelete.run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'Tirage introuvable.' });
  res.json({ ok: true });
});

function csvCell(value) {
  let s = String(value ?? '');
  // Neutralise les formules quand le fichier est ouvert dans un tableur.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

app.get('/api/admin/draws.csv', requireAdmin, (req, res) => {
  let built;
  try { built = buildDrawQuery(req.query); } catch (e) { return res.status(400).send(e.message); }
  const rows = db.prepare(built.sql).all(...built.params);
  const header = ['Date', 'Heure', 'Joueur', 'Personnage', 'N° effet', 'Effet', 'Catégorie', 'Description'];
  const lines = [header.map(csvCell).join(';')];
  for (const d of rows) {
    lines.push([
      formatDateFr(d.drawn_at), formatTimeFr(d.drawn_at), d.pseudo, d.character_name,
      d.effect_number, d.effect_name, CATEGORY_LABELS[d.effect_category] || d.effect_category, d.effect_description,
    ].map(csvCell).join(';'));
  }
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="tirages-nacarion-${parisDay()}.csv"`,
  });
  res.send('﻿' + lines.join('\r\n') + '\r\n'); // BOM : accents corrects dans Excel
});

// ---------------------------- Pages ----------------------------------------
// Seuls ces fichiers sont servis au navigateur (le reste du dossier, dont la base, reste privé).
const PAGES = { '/': 'index.html', '/mj': 'mj.html' };
const ASSETS = {
  '/style.css': 'style.css', '/common.js': 'common.js', '/player.js': 'player.js',
  '/admin.js': 'admin.js', '/favicon.svg': 'favicon.svg',
};
for (const [route, file] of Object.entries(PAGES)) {
  app.get(route, (req, res) => res.sendFile(path.join(__dirname, file)));
}
for (const [route, file] of Object.entries(ASSETS)) {
  app.get(route, (req, res) => res.sendFile(path.join(__dirname, file), { maxAge: '1h' }));
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Adresse inconnue.' }));
app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'index.html')));

app.use((err, req, res, _next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Requête invalide.' });
  console.error(err);
  res.status(500).json({ error: 'Une erreur inattendue est survenue. Réessaie dans un instant.' });
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`Nacarion — tirages : http://localhost:${PORT} (espace MJ : /mj)`));
}

module.exports = app;
