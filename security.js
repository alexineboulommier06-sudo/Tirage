'use strict';
const crypto = require('crypto');

// --- Mots de passe (scrypt, intégré à Node) -------------------------------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

function verifyPassword(password, stored) {
  try {
    const [algo, N, r, p, saltB64, keyB64] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const expected = Buffer.from(keyB64, 'base64');
    const key = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(N), r: Number(r), p: Number(p),
    });
    return crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

// Hash factice : on vérifie quand même un mot de passe quand l'identifiant
// n'existe pas, pour ne pas révéler les identifiants valides par le temps de réponse.
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

// --- Codes joueurs ----------------------------------------------------------
// Sans caractères ambigus (0/O, 1/I/L). 12 caractères ≈ 59 bits d'entropie.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateAccessCode() {
  let code = '';
  for (let i = 0; i < 12; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return code;
}

function normalizeAccessCode(input) {
  return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function formatAccessCode(code) {
  return String(code).match(/.{1,4}/g).join('-');
}

// --- Sessions -----------------------------------------------------------------
function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// --- Cookies ------------------------------------------------------------------
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

// --- Limitation simple des tentatives (mémoire) ---------------------------
function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, Math.min(windowMs, 60_000)).unref();

  return {
    isBlocked(key) {
      const e = hits.get(key);
      return Boolean(e && e.reset > Date.now() && e.count >= max);
    },
    fail(key) {
      const now = Date.now();
      const e = hits.get(key);
      if (!e || e.reset <= now) hits.set(key, { count: 1, reset: now + windowMs });
      else e.count += 1;
    },
    reset(key) { hits.delete(key); },
  };
}

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH,
  generateAccessCode, normalizeAccessCode, formatAccessCode,
  newToken, hashToken, parseCookies, createRateLimiter,
};
