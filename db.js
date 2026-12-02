'use strict';
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'nacarion.sqlite');

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

db.exec(`
CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS players (
  id             INTEGER PRIMARY KEY,
  access_code    TEXT NOT NULL UNIQUE,
  pseudo         TEXT NOT NULL,
  character_name TEXT NOT NULL DEFAULT '',
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL
);

-- Un tirage = une ligne. Le nom et la description de l'effet sont copiés
-- au moment du tirage pour que l'historique reste fidèle si la table change.
CREATE TABLE IF NOT EXISTS draws (
  id                 INTEGER PRIMARY KEY,
  player_id          INTEGER REFERENCES players(id) ON DELETE SET NULL,
  draw_day           TEXT NOT NULL,          -- AAAA-MM-JJ, journée Europe/Paris
  drawn_at           TEXT NOT NULL,          -- horodatage ISO 8601 (UTC)
  effect_number      INTEGER NOT NULL,
  effect_name        TEXT NOT NULL,
  effect_description TEXT NOT NULL,
  effect_category    TEXT NOT NULL,
  pseudo             TEXT NOT NULL,
  character_name     TEXT NOT NULL
);

-- Garantie absolue : un seul tirage par joueur et par journée.
CREATE UNIQUE INDEX IF NOT EXISTS draws_one_per_player_per_day ON draws(player_id, draw_day);
CREATE INDEX IF NOT EXISTS draws_by_day ON draws(draw_day);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('admin', 'player')),
  subject_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_subject ON sessions(kind, subject_id);
`);

module.exports = { db, DB_PATH };
