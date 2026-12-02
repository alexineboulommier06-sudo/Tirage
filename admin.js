'use strict';
/* Espace maître du jeu : joueurs, historique des tirages, export CSV. */

const app = document.getElementById('app');
const S = {
  me: null,
  tab: 'tirages',
  players: [],
  filter: { player: '', from: '', to: '', preset: 'today' },
  justCreatedId: null,
  editingId: null,
};

const playerLink = (p) => `${location.origin}/j/${p.code}`;
const dayLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayShort = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const dtShort = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const fmtDayLong = (day) => dayLong.format(new Date(`${day}T12:00:00Z`));
const fmtDayShort = (day) => dayShort.format(new Date(`${day}T12:00:00Z`));

function render(...nodes) { app.replaceChildren(...nodes); }

/** Appel API qui renvoie vers l'écran de connexion si la session a expiré. */
async function call(method, url, body) {
  try {
    return await api(method, url, body);
  } catch (err) {
    if (err.status === 401 && err.code === 'NO_SESSION') {
      S.me = null;
      showLogin('Ta session a expiré. Reconnecte-toi.');
      throw Object.assign(err, { handled: true });
    }
    throw err;
  }
}

function fail(err) {
  if (!err.handled) toast(err.message, true);
}

// ---------------------------------------------------------------------------
async function start() {
  render(loadingBlock());
  try {
    S.me = await api('GET', '/api/admin/me');
    showApp();
  } catch (err) {
    if (err.status === 401) showLogin();
    else render(h('p', { class: 'notice notice-error', text: err.message }),
      h('button', { class: 'btn btn-primary btn-block', onclick: start, text: 'Réessayer' }));
  }
}

function showLogin(message) {
  app.classList.remove('wide');
  const user = h('input', { type: 'text', id: 'user', autocomplete: 'username', autocapitalize: 'none', required: true });
  const pass = h('input', { type: 'password', id: 'pass', autocomplete: 'current-password', required: true });
  const err = h('p', { class: 'notice notice-error', role: 'alert', hidden: !message, text: message || '' });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-block', text: 'Se connecter' });
  render(
    h('h2', { text: 'Connexion' }),
    h('p', { class: 'lead', text: 'Accès réservé au maître du jeu.' }),
    h('form', {
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        if (!user.value.trim() || !pass.value) {
          err.textContent = 'Saisis ton identifiant et ton mot de passe.';
          err.hidden = false;
          return;
        }
        submit.disabled = true;
        submit.textContent = 'Connexion…';
        try {
          await api('POST', '/api/admin/login', { username: user.value.trim(), password: pass.value });
          start();
        } catch (e2) {
          err.textContent = e2.message;
          err.hidden = false;
          submit.disabled = false;
          submit.textContent = 'Se connecter';
          pass.value = '';
          pass.focus();
        }
      },
    },
      err,
      h('div', { class: 'field' }, h('label', { for: 'user', text: 'Identifiant' }), user),
      h('div', { class: 'field' }, h('label', { for: 'pass', text: 'Mot de passe' }), pass),
      submit,
    ),
  );
  user.focus();
}

// ---------------------------------------------------------------------------
const content = h('div', { id: 'tab-content' });

function showApp() {
  app.classList.add('wide');
  const tabs = [['tirages', 'Tirages'], ['joueurs', 'Joueurs'], ['compte', 'Compte']];
  const tabBar = h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) =>
    h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(S.tab === id), text: label,
      onclick: (e) => {
        S.tab = id;
        tabBar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', 'false'));
        e.currentTarget.setAttribute('aria-selected', 'true');
        loadTab();
      },
    })));
  render(
    h('div', { class: 'topbar' },
      h('h2', { text: 'Espace maître du jeu' }),
      h('div', {},
        h('span', { class: 'who', text: `Connecté·e : ${S.me.username}` }),
        ' ',
        h('button', {
          type: 'button', class: 'btn btn-ghost btn-sm', text: 'Déconnexion',
          onclick: async () => { try { await api('POST', '/api/admin/logout', {}); } catch { /* */ } S.me = null; showLogin(); },
        }),
      ),
    ),
    tabBar,
    content,
  );
  loadTab();
}

function loadTab() {
  if (S.tab === 'tirages') loadDraws();
  else if (S.tab === 'joueurs') loadPlayers();
  else showAccount();
}

// =========================== TIRAGES ========================================
function applyPreset(preset) {
  const today = S.me.today;
  S.filter.preset = preset;
  if (preset === 'today') { S.filter.from = today; S.filter.to = today; }
  else if (preset === '7') { S.filter.from = addDays(today, -6); S.filter.to = today; }
  else if (preset === '30') { S.filter.from = addDays(today, -29); S.filter.to = today; }
  else if (preset === 'all') { S.filter.from = ''; S.filter.to = ''; }
}

function filterQuery() {
  const p = new URLSearchParams();
  if (S.filter.player) p.set('player', S.filter.player);
  if (S.filter.from) p.set('from', S.filter.from);
  if (S.filter.to) p.set('to', S.filter.to);
  return p.toString();
}

async function loadDraws() {
  content.replaceChildren(loadingBlock('Chargement des tirages…'));
  try {
    const me = await call('GET', '/api/admin/me');
    S.me.today = me.today;
    if (S.filter.preset === 'today') applyPreset('today');
    const [players, todayRes, filtered] = await Promise.all([
      call('GET', '/api/admin/players'),
      call('GET', `/api/admin/draws?from=${me.today}&to=${me.today}`),
      call('GET', `/api/admin/draws?${filterQuery()}`),
    ]);
    S.players = players.players;
    renderDraws(todayRes.draws, filtered.draws);
  } catch (err) {
    if (!err.handled) content.replaceChildren(h('p', { class: 'notice notice-error', text: err.message }));
  }
}

function renderDraws(todayDraws, draws) {
  const today = S.me.today;
  const active = S.players.filter((p) => p.active);
  const doneIds = new Set(todayDraws.map((d) => d.playerId));
  const notYet = active.filter((p) => !doneIds.has(p.id));

  const summary = h('section', { class: 'panel today-summary' },
    h('h3', { text: `Aujourd’hui — ${fmtDayLong(today)}` }),
    h('div', {},
      h('span', { class: 'count', text: String(todayDraws.length) }),
      ` tirage${todayDraws.length > 1 ? 's' : ''} sur ${active.length} joueur${active.length > 1 ? 's' : ''} actif${active.length > 1 ? 's' : ''}`,
    ),
    h('div', { class: 'chips' },
      todayDraws.map((d) => h('span', { class: 'chip done', text: `✓ ${d.pseudo} — n° ${d.number}` })),
      notYet.map((p) => h('span', { class: 'chip', text: `${p.pseudo} : pas encore tiré` })),
    ),
  );

  // Filtres
  const playerSel = h('select', { id: 'f-player', onchange: (e) => { S.filter.player = e.target.value; loadDraws(); } },
    h('option', { value: '', text: 'Tous les joueurs' }),
    S.players.map((p) => h('option', { value: String(p.id), text: p.pseudo + (p.active ? '' : ' (désactivé)') })),
    h('option', { value: 'supprimes', text: 'Joueurs supprimés' }),
  );
  playerSel.value = S.filter.player;

  const onDate = () => { S.filter.preset = 'custom'; S.filter.from = fromIn.value; S.filter.to = toIn.value; loadDraws(); };
  const fromIn = h('input', { type: 'date', id: 'f-from', value: S.filter.from, max: today, onchange: onDate });
  const toIn = h('input', { type: 'date', id: 'f-to', value: S.filter.to, max: today, onchange: onDate });

  const presets = [['today', 'Aujourd’hui'], ['7', '7 derniers jours'], ['30', '30 derniers jours'], ['all', 'Tout l’historique']];
  const filters = h('section', { class: 'panel' },
    h('h3', { text: 'Historique' }),
    h('div', { class: 'filters' },
      h('div', { class: 'field' }, h('label', { for: 'f-player', text: 'Joueur' }), playerSel),
      h('div', { class: 'field' }, h('label', { for: 'f-from', text: 'Du' }), fromIn),
      h('div', { class: 'field' }, h('label', { for: 'f-to', text: 'Au' }), toIn),
    ),
    h('div', { class: 'quick' }, presets.map(([id, label]) => h('button', {
      type: 'button', class: 'btn btn-secondary btn-sm', 'aria-pressed': String(S.filter.preset === id), text: label,
      onclick: () => { applyPreset(id); loadDraws(); },
    }))),
  );

  const csvUrl = `/api/admin/draws.csv?${filterQuery()}`;
  const bar = h('div', { class: 'results-bar' },
    h('span', { class: 'count', text: `${draws.length} tirage${draws.length > 1 ? 's' : ''}${describeFilter()}` }),
    h('a', { class: 'btn btn-secondary btn-sm', href: csvUrl, download: '', text: 'Exporter en CSV' }),
  );

  let list;
  if (!draws.length) {
    list = h('p', { class: 'empty', text: 'Aucun tirage pour ces critères.' });
  } else {
    list = h('table', { class: 'draws' },
      h('thead', {}, h('tr', {},
        ['Date', 'Heure', 'Joueur', 'Personnage', 'Effet obtenu', ''].map((t) => h('th', { scope: 'col', text: t })))),
      h('tbody', {}, draws.map((d) => h('tr', { class: d.day === today ? 'is-today' : '' },
        h('td', { class: 'nowrap', 'data-label': 'Date', text: d.date }),
        h('td', { class: 'nowrap', 'data-label': 'Heure', text: d.time }),
        h('td', { 'data-label': 'Joueur', text: d.pseudo + (d.playerId ? '' : ' (supprimé)') }),
        h('td', { 'data-label': 'Personnage', text: d.character }),
        h('td', { class: 'cell-effect' },
          h('div', { class: 'eff-name' }, h('span', { class: 'eff-num', text: `n° ${d.number}` }), d.name, ' ', categoryPill(d)),
          h('div', { class: 'eff-desc', text: d.description }),
        ),
        h('td', { class: 'cell-actions' }, h('button', {
          type: 'button', class: 'btn btn-ghost btn-sm', title: 'Supprimer ce tirage : le joueur pourra retirer ce jour-là',
          text: 'Annuler le tirage',
          onclick: async () => {
            if (!confirm(`Annuler le tirage de ${d.pseudo} du ${d.date} (n° ${d.number} — ${d.name}) ?\n\nIl sera supprimé de l’historique${d.day === today ? ' et le joueur pourra tirer à nouveau aujourd’hui' : ''}.`)) return;
            try { await call('DELETE', `/api/admin/draws/${d.id}`); toast('Tirage annulé.'); loadDraws(); } catch (err) { fail(err); }
          },
        })),
      ))),
    );
  }

  content.replaceChildren(summary, filters, bar, list);
}

function describeFilter() {
  const f = S.filter;
  const parts = [];
  if (f.player) {
    const p = S.players.find((x) => String(x.id) === f.player);
    parts.push(f.player === 'supprimes' ? 'joueurs supprimés' : (p ? p.pseudo : ''));
  }
  if (f.from && f.to && f.from === f.to) parts.push(`le ${fmtDayShort(f.from)}`);
  else {
    if (f.from) parts.push(`depuis le ${fmtDayShort(f.from)}`);
    if (f.to) parts.push(`jusqu’au ${fmtDayShort(f.to)}`);
  }
  return parts.length ? ` · ${parts.join(' · ')}` : ' · tout l’historique';
}

// =========================== JOUEURS ========================================
async function loadPlayers() {
  content.replaceChildren(loadingBlock('Chargement des joueurs…'));
  try {
    S.players = (await call('GET', '/api/admin/players')).players;
    renderPlayers();
  } catch (err) {
    if (!err.handled) content.replaceChildren(h('p', { class: 'notice notice-error', text: err.message }));
  }
}

function inviteMessage(p) {
  return `Voici ton accès personnel pour le tirage du jour de Nacarion :\n${playerLink(p)}\n\n(Ton code joueur, si besoin : ${p.code}). Garde-le pour toi !`;
}

function renderPlayers() {
  const pseudo = h('input', { type: 'text', id: 'np-pseudo', maxlength: '40', required: true, placeholder: 'Ex. : Amphi' });
  const character = h('input', { type: 'text', id: 'np-char', maxlength: '40', placeholder: 'Facultatif' });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary', text: 'Créer l’accès' });
  const addForm = h('section', { class: 'panel' },
    h('h3', { text: 'Ajouter un joueur' }),
    h('form', {
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        if (!pseudo.value.trim()) { toast('Indique le pseudo du joueur.', true); pseudo.focus(); return; }
        submit.disabled = true;
        try {
          const { player } = await call('POST', '/api/admin/players', { pseudo: pseudo.value, character: character.value });
          S.justCreatedId = player.id;
          toast(`Accès créé pour ${player.pseudo}.`);
          loadPlayers();
        } catch (err) { fail(err); submit.disabled = false; }
      },
    },
      h('div', { class: 'two-cols' },
        h('div', { class: 'field' }, h('label', { for: 'np-pseudo', text: 'Pseudo du joueur' }), pseudo),
        h('div', { class: 'field' }, h('label', { for: 'np-char', text: 'Personnage' }), character),
      ),
      submit,
      h('p', { class: 'muted small', text: 'Un lien privé et un code joueur sont générés. Envoie-les au joueur : ils lui servent d’identité sur tous ses appareils.' }),
    ),
  );

  const nodes = [addForm];

  const created = S.players.find((p) => p.id === S.justCreatedId);
  if (created) {
    nodes.push(h('section', { class: 'panel created-box' },
      h('h3', { text: `Accès de ${created.pseudo} prêt` }),
      h('p', { class: 'small', text: 'Envoie ce lien au joueur (SMS, Discord…). Il pourra aussi saisir son code sur la page d’accueil.' }),
      accessRow(created),
      h('div', { class: 'p-actions' },
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', text: 'Copier un message d’invitation',
          onclick: async () => toast(await copyText(inviteMessage(created)) ? 'Message copié.' : 'Copie impossible : sélectionne le lien à la main.', false) }),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', text: 'Fermer', onclick: () => { S.justCreatedId = null; renderPlayers(); } }),
      ),
    ));
  }

  if (!S.players.length) {
    nodes.push(h('p', { class: 'empty', text: 'Aucun joueur pour l’instant. Crée le premier accès ci-dessus.' }));
  } else {
    nodes.push(h('h3', { text: `Joueurs (${S.players.length})` }));
    nodes.push(h('div', { class: 'player-grid' }, S.players.map(playerCard)));
  }
  content.replaceChildren(...nodes);
}

function accessRow(p) {
  const input = h('input', { type: 'text', readonly: true, value: playerLink(p), 'aria-label': `Lien privé de ${p.pseudo}`, onfocus: (e) => e.target.select() });
  return h('div', {},
    h('div', { class: 'access' }, input,
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', text: 'Copier',
        onclick: async () => toast(await copyText(playerLink(p)) ? 'Lien copié.' : 'Copie impossible : sélectionne le lien à la main.') })),
    h('div', { class: 'p-code' }, 'Code joueur : ', h('b', { text: p.code })),
  );
}

function playerCard(p) {
  const card = h('article', { class: `player-card${p.active ? '' : ' inactive'}` });
  const head = h('div', { class: 'p-head' },
    h('div', {},
      h('div', { class: 'p-name', text: p.pseudo }),
      h('div', { class: 'p-char', text: p.character || 'Personnage non renseigné' }),
      h('div', { class: 'p-stats', text: `${p.drawCount} tirage${p.drawCount > 1 ? 's' : ''}${p.lastDrawAt ? ` · dernier : ${dtShort.format(new Date(p.lastDrawAt))}` : ''}` }),
    ),
    h('span', { class: `status ${p.active ? 'on' : 'off'}`, text: p.active ? 'Actif' : 'Désactivé' }),
  );
  card.append(head);

  if (S.editingId === p.id) {
    const ps = h('input', { type: 'text', value: p.pseudo, maxlength: '40', 'aria-label': 'Pseudo' });
    const ch = h('input', { type: 'text', value: p.character, maxlength: '40', 'aria-label': 'Personnage', placeholder: 'Personnage' });
    card.append(h('form', {
      class: 'p-edit', novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await call('PATCH', `/api/admin/players/${p.id}`, { pseudo: ps.value, character: ch.value });
          S.editingId = null; toast('Joueur mis à jour.'); loadPlayers();
        } catch (err) { fail(err); }
      },
    }, ps, ch, h('div', { class: 'p-actions' },
      h('button', { type: 'submit', class: 'btn btn-primary btn-sm', text: 'Enregistrer' }),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', text: 'Annuler', onclick: () => { S.editingId = null; renderPlayers(); } }),
    )));
    return card;
  }

  if (p.active) card.append(accessRow(p));

  const act = (label, cls, fn) => h('button', { type: 'button', class: `btn ${cls} btn-sm`, text: label, onclick: fn });
  card.append(h('div', { class: 'p-actions' },
    p.active && act('Copier l’invitation', 'btn-secondary', async () => toast(await copyText(inviteMessage(p)) ? 'Message copié.' : 'Copie impossible.')),
    act('Modifier', 'btn-ghost', () => { S.editingId = p.id; renderPlayers(); }),
    p.active && act('Nouveau code', 'btn-ghost', async () => {
      if (!confirm(`Générer un nouveau lien pour ${p.pseudo} ?\n\nL’ancien lien et l’ancien code ne fonctionneront plus, et ses appareils seront déconnectés.`)) return;
      try { await call('POST', `/api/admin/players/${p.id}/regenerate`, {}); S.justCreatedId = p.id; toast('Nouveau lien généré.'); loadPlayers(); } catch (err) { fail(err); }
    }),
    act(p.active ? 'Désactiver' : 'Réactiver', p.active ? 'btn-ghost' : 'btn-secondary', async () => {
      if (p.active && !confirm(`Désactiver l’accès de ${p.pseudo} ? Il ne pourra plus tirer ni voir ses résultats. Son historique est conservé.`)) return;
      try { await call('PATCH', `/api/admin/players/${p.id}`, { active: !p.active }); toast(p.active ? 'Accès désactivé.' : 'Accès réactivé.'); loadPlayers(); } catch (err) { fail(err); }
    }),
    act('Supprimer', 'btn-danger', async () => {
      if (!confirm(`Supprimer définitivement ${p.pseudo} ?\n\nSes tirages restent dans l’historique (avec son pseudo), mais son accès est effacé. Pour une simple pause, préfère « Désactiver ».`)) return;
      try { await call('DELETE', `/api/admin/players/${p.id}`); toast('Joueur supprimé.'); loadPlayers(); } catch (err) { fail(err); }
    }),
  ));
  return card;
}

// =========================== COMPTE =========================================
function showAccount() {
  const cur = h('input', { type: 'password', id: 'pw-cur', autocomplete: 'current-password' });
  const nxt = h('input', { type: 'password', id: 'pw-new', autocomplete: 'new-password', minlength: '10' });
  const cnf = h('input', { type: 'password', id: 'pw-cnf', autocomplete: 'new-password' });
  const msg = h('p', { class: 'notice', role: 'status', hidden: true });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary', text: 'Changer le mot de passe' });
  const show = (text, ok) => { msg.textContent = text; msg.className = `notice ${ok ? 'notice-ok' : 'notice-error'}`; msg.hidden = false; };

  content.replaceChildren(
    h('section', { class: 'panel' },
      h('h3', { text: 'Adresse à partager' }),
      h('p', { class: 'small', text: 'Page d’accueil des joueurs (accès par code) :' }),
      h('div', { class: 'access' }, h('input', { type: 'text', readonly: true, value: `${location.origin}/`, 'aria-label': 'Adresse du site' })),
      h('p', { class: 'muted small', text: `Table chargée : ${S.me.effectCount} effets. Journée calculée à l’heure de Paris, remise à zéro à minuit.` }),
    ),
    h('section', { class: 'panel' },
      h('h3', { text: 'Changer mon mot de passe' }),
      h('form', {
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          if (nxt.value.length < 10) return show('Le nouveau mot de passe doit faire au moins 10 caractères.');
          if (nxt.value !== cnf.value) return show('Les deux nouveaux mots de passe ne correspondent pas.');
          submit.disabled = true;
          try {
            await call('POST', '/api/admin/password', { current: cur.value, next: nxt.value });
            cur.value = nxt.value = cnf.value = '';
            show('Mot de passe modifié. Tes autres sessions ont été déconnectées.', true);
          } catch (err) { if (!err.handled) show(err.message); }
          submit.disabled = false;
        },
      },
        msg,
        h('div', { class: 'field' }, h('label', { for: 'pw-cur', text: 'Mot de passe actuel' }), cur),
        h('div', { class: 'field' }, h('label', { for: 'pw-new', text: 'Nouveau mot de passe' }), nxt, h('div', { class: 'hint', text: '10 caractères minimum.' })),
        h('div', { class: 'field' }, h('label', { for: 'pw-cnf', text: 'Confirme le nouveau mot de passe' }), cnf),
        submit,
      ),
    ),
  );
}

start();
