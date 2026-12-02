'use strict';
// Crée un compte maître du jeu, ou change le mot de passe d'un compte existant.
// Usage : npm run create-admin -- <identifiant>
const readline = require('readline');
const { db } = require('./db');
const { hashPassword } = require('./security');

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, (answer) => { rl.output.write('\n'); rl.close(); resolve(answer); });
  });
}

(async () => {
  const username = (process.argv[2] || '').trim();
  if (!username) {
    console.error('Usage : npm run create-admin -- <identifiant>');
    process.exit(1);
  }
  const password = process.env.ADMIN_PASSWORD_INPUT || await askHidden('Mot de passe (10 caractères minimum) : ');
  if (password.length < 10) {
    console.error('Mot de passe trop court : 10 caractères minimum.');
    process.exit(1);
  }
  if (!process.env.ADMIN_PASSWORD_INPUT) {
    const again = await askHidden('Confirme le mot de passe : ');
    if (again !== password) { console.error('Les deux mots de passe sont différents.'); process.exit(1); }
  }
  const existing = db.prepare('SELECT id FROM admins WHERE username = ?').get(username);
  if (existing) {
    db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hashPassword(password), existing.id);
    db.prepare("DELETE FROM sessions WHERE kind = 'admin' AND subject_id = ?").run(existing.id);
    console.log(`Mot de passe du compte « ${username} » mis à jour.`);
  } else {
    db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
      .run(username, hashPassword(password), new Date().toISOString());
    console.log(`Compte maître du jeu « ${username} » créé. Connecte-toi sur /mj`);
  }
})();
