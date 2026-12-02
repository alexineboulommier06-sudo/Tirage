'use strict';
/* Outils partagés entre l'espace joueur et l'espace MJ. */

/** Crée un élément DOM. Le texte est toujours inséré via textContent (aucune injection HTML). */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === undefined || c === null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

/** Appel à l'API JSON avec messages d'erreur compréhensibles. */
async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Impossible de joindre le serveur. Vérifie ta connexion internet puis réessaie.', 0);
  }
  let data = null;
  try { data = await res.json(); } catch { /* réponse vide */ }
  if (!res.ok) {
    throw new ApiError((data && data.error) || 'Une erreur est survenue. Réessaie dans un instant.', res.status, data && data.code);
  }
  return data;
}

let toastTimer;
function toast(message, isError) {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(el);
  }
  el.textContent = message;
  el.classList.toggle('error', Boolean(isError));
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Dessin d'un d20 (icosaèdre vu de face). */
function d20Svg(className, label) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('class', className || '');
  svg.setAttribute('aria-hidden', 'true');
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('fill', 'none');
  g.setAttribute('stroke', 'currentColor');
  g.setAttribute('stroke-width', '3');
  g.setAttribute('stroke-linejoin', 'round');
  const paths = [
    'M50 4 L90 27 L90 73 L50 96 L10 73 L10 27 Z',
    'M50 28 L28 66 L72 66 Z',
    'M50 28 L50 4 M50 28 L10 27 M50 28 L90 27',
    'M28 66 L10 27 M28 66 L10 73 M28 66 L50 96',
    'M72 66 L90 27 M72 66 L90 73 M72 66 L50 96',
  ];
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    g.append(p);
  }
  const fill = document.createElementNS(SVG_NS, 'path');
  fill.setAttribute('d', 'M50 28 L28 66 L72 66 Z');
  fill.setAttribute('fill', 'currentColor');
  fill.setAttribute('opacity', '.12');
  svg.append(fill, g);
  if (label !== undefined) {
    const t = document.createElementNS(SVG_NS, 'text');
    t.setAttribute('x', '50');
    t.setAttribute('y', '58');
    t.setAttribute('text-anchor', 'middle');
    t.textContent = label;
    svg.append(t);
  }
  return svg;
}

function loadingBlock(text) {
  return h('div', { class: 'loading', role: 'status' }, d20Svg('spin'), text || 'Chargement…');
}

function categoryPill(draw) {
  return h('span', { class: `pill cat-${draw.category}`, text: draw.categoryLabel });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { readonly: true });
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
