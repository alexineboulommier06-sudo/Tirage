# Nacarion — Le tirage du jour

Site de tirage quotidien d’un effet aléatoire (table de 120 effets) pour les joueurs de Nacarion.

- **Joueurs** : un lien privé (ou un code) → pseudo + personnage → bouton « Tirer mon effet ».
- **Un tirage par jour et par joueur**, journée calculée à l’heure de Paris, remise à zéro à minuit. Vérifié par le serveur et garanti par la base de données (même avec des doubles clics, plusieurs onglets ou plusieurs appareils).
- **Espace MJ** (`/mj`) : création des accès, historique filtrable, tirages du jour, export CSV, annulation d’un tirage.

---

## 1. Ce qu’il y a dans le dossier

Tous les fichiers sont à plat (aucun sous-dossier), pour pouvoir les envoyer sur GitHub depuis un téléphone.

```
server.js          Le serveur (pages + API + règles de tirage)
effects.js         La table des 120 effets (texte repris du PDF)
db.js              La base de données SQLite (créée automatiquement)
security.js        Mots de passe, codes joueurs, sessions
time.js            Calcul de la journée Europe/Paris
create-admin.js    Créer un compte MJ / changer son mot de passe
index.html, player.js         Page des joueurs
mj.html, admin.js             Espace maître du jeu
style.css, common.js, favicon.svg   Apparence et outils communs
package.json, package-lock.json     Dépendances
```

Architecture : **Node.js + Express + SQLite**. Seules les pages et leurs fichiers d’apparence sont visibles depuis Internet ; le code du serveur et la base restent privés.

---

## 2. Essayer sur ton ordinateur (facultatif)

Prérequis : [Node.js](https://nodejs.org) version 20 ou plus récente.

```bash
cd nacarion-tirages
npm install
ADMIN_USERNAME=alexine ADMIN_PASSWORD='un-mot-de-passe-long' npm start
```

Sous Windows (PowerShell) :

```powershell
$env:ADMIN_USERNAME="alexine"; $env:ADMIN_PASSWORD="un-mot-de-passe-long"; npm start
```

Puis ouvre <http://localhost:3000/mj>. La base est créée dans le dossier `data/`.

---

## 3. Le premier compte maître du jeu

Deux façons, au choix :

**A. Par variables d’environnement (le plus simple en ligne)**
Définis `ADMIN_USERNAME` et `ADMIN_PASSWORD` (10 caractères minimum) avant le premier démarrage. Le compte est créé **uniquement s’il n’existe encore aucun compte MJ**. Une fois connecté·e, tu peux supprimer `ADMIN_PASSWORD` des variables et changer ton mot de passe dans l’onglet **Compte**.

**B. En ligne de commande (sur le serveur)**

```bash
npm run create-admin -- alexine
```

Le mot de passe est demandé de façon masquée. La même commande sur un identifiant existant **réinitialise son mot de passe** (utile en cas d’oubli) et le déconnecte partout.

---

## 4. Mettre le site en ligne

Le site a besoin d’un hébergement Node.js **avec un disque persistant** : c’est là que vit le fichier de base de données. Sans disque persistant, l’historique serait perdu à chaque redéploiement.

### Option recommandée : Railway (sans serveur à gérer)

1. Mets le dossier dans un dépôt GitHub (privé de préférence).
2. Sur [railway.com](https://railway.com), crée un projet → *Deploy from GitHub repo* → choisis le dépôt. Railway détecte Node.js et lance `npm start`.
3. Ajoute un **volume** au service (clic droit sur le projet ou ⌘K → *Volume*), avec le point de montage **`/data`**. Le site l’utilise automatiquement (variable `RAILWAY_VOLUME_MOUNT_PATH` fournie par Railway).
4. Dans **Variables**, ajoute `ADMIN_USERNAME` et `ADMIN_PASSWORD`.
5. Dans **Settings → Networking**, clique sur *Generate Domain* pour obtenir l’adresse publique (en `https://`). Tu peux aussi brancher ton propre nom de domaine.
6. Ouvre `https://ton-adresse/mj`, connecte-toi, crée les accès des joueurs.

Vérifie les tarifs actuels sur le site de Railway avant de te lancer. Fly.io et Render (avec disque persistant) fonctionnent de la même façon : point de montage du disque → variable `DATA_DIR`.

### Variables d’environnement

| Variable | Rôle | Par défaut |
|---|---|---|
| `PORT` | Port d’écoute | `3000` (fourni automatiquement par la plupart des hébergeurs) |
| `DATA_DIR` | Dossier de la base de données | `RAILWAY_VOLUME_MOUNT_PATH`, sinon `./data` |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Premier compte MJ | — |
| `TRUST_PROXY` | Nombre de proxys devant le site (HTTPS) | `1` |

### Sauvegarde

Toute la mémoire du site tient dans `nacarion.sqlite` (dans `DATA_DIR`). Copie ce fichier de temps en temps (site arrêté, ou avec `sqlite3 nacarion.sqlite ".backup sauvegarde.sqlite"`). Railway propose aussi des sauvegardes de volume.

---

## 5. Utilisation au quotidien

**Créer un joueur** : onglet *Joueurs* → pseudo (+ personnage facultatif) → *Créer l’accès*. Copie le lien (ou le message d’invitation tout prêt) et envoie-le au joueur. Le lien l’identifie sur tous ses appareils ; le code sert de secours sur la page d’accueil.

**Lien perdu ou partagé par erreur** : *Nouveau code*. L’ancien lien cesse de fonctionner et ses appareils sont déconnectés ; ses tirages sont conservés.

**Pause d’un joueur** : *Désactiver* (réversible). *Supprimer* efface l’accès mais garde ses tirages dans l’historique.

**Relance prévue par la table** (règle « Cumuls » : effet favorable déjà couvert ou inutilisable) : onglet *Tirages* → *Annuler le tirage* sur la ligne concernée. Le joueur peut alors tirer à nouveau le jour même.

**Historique** : filtres par joueur et par dates, raccourcis *Aujourd’hui / 7 jours / 30 jours / Tout*. *Exporter en CSV* exporte exactement ce qui est filtré (séparateur `;`, s’ouvre directement dans Excel ou LibreOffice).

---

## 6. Modifier la table des effets

Édite `src/effects.js` puis redéploie. Les tirages déjà enregistrés gardent **leur propre copie** du nom et de la description : l’historique reste fidèle. Si tu changes le nombre d’effets, le tirage s’adapte automatiquement (1 à N, équiprobable) et la répartition des catégories se règle dans la fonction `categoryOf`.

---

## 7. Comment le « un tirage par jour » est garanti

1. Le jour est calculé **par le serveur** au fuseau `Europe/Paris` (heure d’été/hiver comprise), jamais par le navigateur.
2. Le tirage (`crypto.randomInt(1, 121)`, équiprobable) et son enregistrement se font dans une **transaction exclusive** : un tirage déjà présent pour ce joueur et ce jour est renvoyé tel quel.
3. Un **index unique (joueur, jour)** dans la base rend physiquement impossible un second enregistrement, même en cas de requêtes simultanées.
4. Le résultat est enregistré **avant** d’être envoyé au navigateur ; l’animation ne fait qu’attendre la réponse.
5. Côté page, le bouton est bloqué pendant le tirage (anti double-clic).

Sécurité : mots de passe MJ hachés (scrypt), sessions en cookies `HttpOnly`, codes joueurs aléatoires de 12 caractères, limitation des tentatives de connexion, protection contre les requêtes venant d’autres sites, en-têtes de sécurité stricts.

