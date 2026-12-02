'use strict';
/* Espace joueur : connexion par code / lien privé, tirage, résultat. */

const app = document.getElementById('app');
let state = null;      // dernière réponse de /api/me
let drawing = false;   // verrou anti double-clic

const URL_ERRORS = {
  lien: 'Ce lien n’est pas (ou plus) valide. Demande un nouveau lien à ton maître du jeu, ou saisis ton code ci-dessous.',
  trop: 'Trop de tentatives. Patiente un quart d’heure avant de réessayer.',
};

function render(...nodes) {
  app.replaceChildren(...nodes);
}

async function start() {
  render(loadingBlock('Ouverture du grimoire…'));
  const params = new URLSearchParams(location.search);
  const urlError = URL_ERRORS[params.get('erreur')];
  if (params.has('erreur')) history.replaceState(null, '', '/');
  try {
    state = await api('GET', '/api/me');
    if (state.todayDraw) showResult(state.todayDraw, true);
    else showDrawForm();
  } catch (err) {
    if (err.status === 401) showLogin(urlError);
    else showFatal(err.message);
  }
}

function showFatal(message) {
  render(
    h('p', { class: 'notice notice-error', text: message }),
    h('button', { class: 'btn btn-primary btn-block', onclick: start, text: 'Réessayer' }),
  );
}

// ---------------------------------------------------------------------------
function showLogin(errorMessage) {
  const input = h('input', {
    type: 'text', id: 'code', name: 'code', class: 'code-input',
    autocomplete: 'off', autocapitalize: 'characters', spellcheck: false,
    placeholder: 'ABCD-EFGH-JKLM', required: true, inputmode: 'text', maxlength: '20',
  });
  const errorBox = h('p', { class: 'notice notice-error', role: 'alert', hidden: !errorMessage, text: errorMessage || '' });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-block', text: 'Entrer' });

  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      const code = input.value.trim();
      if (!code) {
        errorBox.textContent = 'Saisis le code joueur que ton maître du jeu t’a donné.';
        errorBox.hidden = false;
        input.focus();
        return;
      }
      submit.disabled = true;
      submit.textContent = 'Vérification…';
      errorBox.hidden = true;
      try {
        await api('POST', '/api/player/login', { code });
        start();
      } catch (err) {
        errorBox.textContent = err.message;
        errorBox.hidden = false;
        submit.disabled = false;
        submit.textContent = 'Entrer';
      }
    },
  },
    errorBox,
    h('div', { class: 'field' },
      h('label', { for: 'code', text: 'Ton code joueur' }),
      input,
      h('div', { class: 'hint', text: 'Il t’a été donné par ton maître du jeu, avec ton lien personnel.' }),
    ),
    submit,
  );

  render(
    h('h2', { text: 'Bienvenue, voyageur' }),
    h('p', { class: 'lead', text: 'Ouvre ton lien personnel, ou saisis ton code joueur pour accéder à ton tirage du jour.' }),
    form,
  );
  if (!errorMessage) input.focus();
}

// ---------------------------------------------------------------------------
function showDrawForm(errorMessage) {
  const p = state.player;
  const pseudo = h('input', { type: 'text', id: 'pseudo', name: 'pseudo', value: p.pseudo || '', maxlength: '40', autocomplete: 'nickname', required: true });
  const character = h('input', { type: 'text', id: 'character', name: 'character', value: p.character || '', maxlength: '40', autocomplete: 'off', required: true, placeholder: 'Ex. : Syreine' });
  const errorBox = h('p', { class: 'notice notice-error', role: 'alert', hidden: !errorMessage, text: errorMessage || '' });
  const button = h('button', { type: 'submit', class: 'btn btn-draw' }, d20Svg(), 'Tirer mon effet');

  const form = h('form', {
    novalidate: true,
    onsubmit: (e) => {
      e.preventDefault();
      if (drawing) return;
      const values = { pseudo: pseudo.value.trim(), character: character.value.trim() };
      if (!values.pseudo || !values.character) {
        errorBox.textContent = !values.pseudo ? 'Indique ton pseudo.' : 'Indique le nom de ton personnage.';
        errorBox.hidden = false;
        (!values.pseudo ? pseudo : character).focus();
        return;
      }
      button.disabled = true;
      doDraw(values);
    },
  },
    errorBox,
    h('div', { class: 'two-cols' },
      h('div', { class: 'field' }, h('label', { for: 'pseudo', text: 'Ton pseudo' }), pseudo),
      h('div', { class: 'field' }, h('label', { for: 'character', text: 'Ton personnage' }), character),
    ),
    button,
    h('p', { class: 'next-draw', text: 'Un seul tirage par jour : le résultat est enregistré dès que tu cliques.' }),
  );

  render(
    h('h2', { text: p.pseudo ? `Bonjour ${p.pseudo} !` : 'Bonjour !' }),
    h('p', { class: 'lead', text: 'Vérifie ton pseudo et ton personnage, puis lance le dé pour découvrir l’effet qui t’accompagnera pendant ta session.' }),
    form,
    ...extras(),
  );
}

// ---------------------------------------------------------------------------
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function doDraw(values) {
  drawing = true;
  const die = d20Svg('die is-rolling');
  const number = h('div', { class: 'roll-number', 'aria-hidden': 'true', text: '—' });
  render(h('div', { class: 'rolling', role: 'status' }, die, number, h('p', { text: 'Le dé roule…' })));

  // Le serveur tire ET enregistre le résultat ; l'animation ne fait que patienter.
  let ticker;
  if (!reducedMotion) {
    ticker = setInterval(() => { number.textContent = String(1 + Math.floor(Math.random() * 120)); }, 70);
  }
  const minDuration = wait(reducedMotion ? 300 : 1500);

  try {
    const [res] = await Promise.all([api('POST', '/api/draw', values), minDuration]);
    clearInterval(ticker);
    number.textContent = String(res.draw.number);
    die.classList.remove('is-rolling');
    state.player = { pseudo: res.draw.pseudo, character: res.draw.character };
    state.todayDraw = res.draw;
    await wait(reducedMotion ? 0 : 450);
    showResult(res.draw, res.alreadyDrawn);
  } catch (err) {
    clearInterval(ticker);
    if (err.status === 401) { showLogin(err.message); }
    else { showDrawForm(err.message); }
  } finally {
    drawing = false;
  }
}

// ---------------------------------------------------------------------------
function effectCard(d) {
  return h('article', { class: 'effect-card', 'aria-labelledby': 'effect-name' },
    h('div', { class: 'effect-number', 'aria-label': `Effet numéro ${d.number}` }, String(d.number)),
    h('div', { class: 'effect-label', text: `Effet n° ${d.number} sur 120` }),
    h('h2', { class: 'effect-name', id: 'effect-name', text: d.name }),
    categoryPill(d),
    h('p', { class: 'effect-desc', text: d.description }),
    h('div', { class: 'effect-meta' },
      'Tiré le ', h('strong', { text: d.date }), ' à ', h('strong', { text: d.time }),
      h('br'),
      `${d.pseudo} · ${d.character}`,
    ),
  );
}

function showResult(d, already) {
  render(
    already
      ? h('p', { class: 'notice notice-info', role: 'status', text: 'Tu as déjà effectué ton tirage aujourd’hui. Voici ton effet.' })
      : h('p', { class: 'notice notice-ok', role: 'status', text: 'Ton tirage est enregistré. Voici ton effet du jour !' }),
    effectCard(d),
    h('p', { class: 'next-draw', text: 'Effet actif jusqu’à ton prochain repos long. Prochain tirage possible demain, dès minuit.' }),
    ...extras(),
  );
}

// ---------------------------------------------------------------------------
function extras() {
  const nodes = [];
  if (state.history && state.history.length) {
    nodes.push(h('details', { class: 'fold' },
      h('summary', { text: `Mes tirages précédents (${state.history.length})` }),
      h('ul', { class: 'history-list' }, state.history.map((d) =>
        h('li', {},
          h('div', { class: 'h-top' },
            h('span', { class: 'h-num', text: `n° ${d.number}` }),
            h('span', { class: 'h-name', text: d.name }),
            h('span', { class: 'h-date', text: d.date }),
          ),
          h('p', { class: 'h-desc', text: d.description }),
        ))),
    ));
  }
  if (state.rules) {
    nodes.push(h('details', { class: 'fold' },
      h('summary', { text: 'Règles de la table' }),
      h('dl', { class: 'rules' }, state.rules.flatMap(([t, d]) => [h('dt', { text: t }), h('dd', { text: d })])),
    ));
  }
  nodes.push(h('div', { class: 'footer-links' },
    h('button', {
      type: 'button', class: 'btn btn-ghost btn-sm', text: 'Se déconnecter de cet appareil',
      onclick: async () => {
        if (!confirm('Te déconnecter de cet appareil ? Tu pourras revenir avec ton lien ou ton code joueur.')) return;
        try { await api('POST', '/api/player/logout', {}); } catch { /* sans importance */ }
        state = null;
        showLogin();
      },
    }),
  ));
  return nodes;
}

start();
