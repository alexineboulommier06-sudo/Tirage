'use strict';
// Toute la notion de « journée » est calculée dans le fuseau Europe/Paris
// (heure d'été / d'hiver gérées automatiquement), quel que soit le fuseau du serveur.
const TZ = 'Europe/Paris';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const dateFr = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFr = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Journée Europe/Paris au format AAAA-MM-JJ. */
function parisDay(date = new Date()) {
  return dayFmt.format(date);
}

function formatDateFr(iso) { return dateFr.format(new Date(iso)); }
function formatTimeFr(iso) { return timeFr.format(new Date(iso)); }

function isValidDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

module.exports = { TZ, parisDay, formatDateFr, formatTimeFr, isValidDay };
