# Explications des étapes 7 et 8 (écrit par Claude, pour m'aider à comprendre)

> Ce fichier a été rédigé par l'IA (Claude Code) pour m'expliquer le code produit pour les étapes 7 et 8.
> Il fait suite à `explications-etapes-1-a-6.md`. Ce n'est pas mon README : le README est écrit par moi, à partir de ce que j'ai compris ici.

---

## Étape 7 : la section « Prochainement au cinéma »

**Le besoin** : un rail sur l'accueil avec les 6 prochains films à sortir, du plus proche au plus lointain. Pour ces films, on affiche « Sortie le 21 décembre 2026 » au lieu de l'année et de la note, sans lien « Tout voir ». Et la bannière « À l'affiche » ne doit jamais montrer un film pas encore sorti.

**Fichiers** : `app/models/movie.ts`, `app/controllers/home_controller.ts`, `app/transformers/movie_transformer.ts`, `inertia/components/movie_card.tsx`, `inertia/components/movie_rail.tsx`, `inertia/pages/home.tsx`.

### Les scopes Lucid

Un **scope** est un morceau de requête réutilisable, défini dans le modèle :

```ts
static upcoming = scope((query) => {
  query.where('release_date', '>', Movie.today().toISODate()!)
})
```

On l'utilise avec `Movie.query().withScopes((scopes) => scopes.upcoming())`. On en a deux :

| Scope | Condition | Utilisé pour |
|---|---|---|
| `upcoming` | sortie **après** aujourd'hui | le rail « Prochainement » |
| `released` | sortie aujourd'hui **ou avant** | la bannière et « Dernières sorties » |

Choix fait : **un film qui sort aujourd'hui compte comme sorti**. C'est cohérent avec l'étape 9 : l'alerte part le jour de la sortie, donc ce jour-là le film est « sorti ».

Correction au passage : « Dernières sorties » utilisait `DateTime.now()` (l'heure UTC du serveur). Elle utilise maintenant `released()`, qui s'appuie sur `Movie.today()` (heure de Paris).

### La date en toutes lettres

- `Movie.releaseDateLabel` (getter du modèle) donne « 21 décembre 2026 », ou « 1er janvier 2027 » le premier du mois. Luxon formate en français avec `setLocale('fr')`.
- Le transformer a une nouvelle **variante** `toUpcoming` qui renvoie `releaseLabel: "Sortie le 21 décembre 2026"`. Une variante est une autre façon de transformer le même modèle en JSON pour le front.
- La date est formatée **côté serveur**, donc pas de souci de fuseau horaire dans le navigateur.

### Le front

- `MovieCard` : si la vignette a un `releaseLabel`, elle l'affiche. Sinon, elle affiche l'année et la note comme avant.
- `MovieRail` : nouvelle option `showAllLink` (vraie par défaut), mise à `false` pour ce rail. Le catalogue complet n'est pas trié par date, donc « Tout voir » n'aurait pas de sens ici.
- Si aucun film n'est à venir, la liste est vide et `MovieRail` ne renvoie rien (`return null`) : la section disparaît.

---

## Étape 8 : suivre un film à venir

**Le besoin** : un utilisateur connecté clique sur « M'avertir à la sortie » sur la fiche d'un film pas encore sorti. Il reçoit un mail de confirmation, et le jour de la sortie il recevra une alerte (étape 9).

### 1. Installer le mail

`node ace add @adonisjs/mail --transports=smtp` a créé `config/mail.ts`, ajouté le provider dans `adonisrc.ts` et les variables dans `.env` / `start/env.ts` :

| Variable | Valeur en local |
|---|---|
| `SMTP_HOST` / `SMTP_PORT` | `localhost` / `1025` (MailDev) |
| `MAIL_FROM_NAME` / `MAIL_FROM_ADDRESS` | l'expéditeur des mails |

**MailDev** (`npx maildev`) est un faux serveur mail. Il reçoit les mails sur le port 1025 et les affiche sur http://localhost:1080, sans rien envoyer à de vraies adresses.

### 2. La table `movie_follows`

| Colonne | Rôle |
|---|---|
| `user_id` | qui suit (clé étrangère vers `users`) |
| `movie_id` | quel film (clé étrangère vers `movies`) |
| `notified_at` | quand l'alerte de sortie est partie. `null` = pas encore envoyée (sert à l'étape 9) |

Trois garanties **données par la base**, pas par le code :

- **`unique(['user_id', 'movie_id'])`** : impossible d'avoir deux lignes pour le même utilisateur et le même film. Même avec un double clic ou deux onglets, la base refuse la 2ᵉ insertion.
- **`onDelete('CASCADE')`** sur les deux clés : si on supprime un utilisateur ou un film, ses suivis sont supprimés automatiquement.
- **`foreign_keys = ON`** dans `config/database.ts` : piège de SQLite, il **ignore les clés étrangères par défaut**. Sans cette ligne, le cascade ne fait rien. On l'active sur chaque connexion, à côté du mode WAL.

On ne modifie pas une migration déjà jouée, on en crée une nouvelle (règle de `AGENTS.md`).

### 3. La règle « pas encore sorti », à un seul endroit

Dans `app/models/movie.ts` :

```ts
get isUpcoming(): boolean {
  return this.releaseDate !== null && this.releaseDate.toISODate()! > Movie.today().toISODate()!
}
```

- `isUpcoming` sert **au contrôleur** (refuser un film déjà sorti), **à l'affichage** (le transformer l'envoie à la page, qui décide d'afficher le bouton) et au mail.
- Les scopes de l'étape 7 sont la même règle traduite en SQL, écrite juste à côté.
- Pourquoi comparer les dates en texte `AAAA-MM-JJ` ? Comparer deux `DateTime` compare aussi l'heure et le fuseau : minuit UTC n'est pas minuit à Paris, et un film qui sort aujourd'hui serait compté comme « à venir ».

### 4. Les routes et le contrôleur

| Route | Action |
|---|---|
| `POST /movies/:id/follow` | suivre (`movies.follow`) |
| `DELETE /movies/:id/follow` | ne plus suivre (`movies.unfollow`) |

Les deux sont dans le groupe protégé par le middleware **`auth`** : un visiteur non connecté est renvoyé vers `/login`.

`MovieFollowsController.store` :

1. Charge le film (404 s'il n'existe pas).
2. **Revérifie `movie.isUpcoming`** : on ne fait jamais confiance au front. Quelqu'un peut envoyer la requête à la main, sans le bouton.
3. Crée le suivi. Si la contrainte unique bloque (`SQLITE_CONSTRAINT_UNIQUE`), on affiche « Vous suivez déjà ce film » au lieu d'une erreur 500.
4. **Met un `SendFollowConfirmationJob` dans la file `mails`**, puis répond tout de suite avec un message flash.

`destroy` supprime la ligne de l'utilisateur pour ce film.

### 5. Le mail de confirmation, sans ralentir la requête

C'est le point le plus important à savoir expliquer.

- Le contrôleur **n'envoie pas** le mail : il écrit juste une ligne dans `queue_jobs`, ce qui prend quelques millisecondes.
- C'est le **worker** qui exécute `SendFollowConfirmationJob` : il charge le suivi, l'utilisateur et le film, puis appelle `mail.send(new FollowConfirmationMail(...))`.
- Si le serveur SMTP est en panne, c'est **le job** qui échoue, pas la requête. Il fait `throw`, donc la file réessaie (5 fois, délai qui double). L'utilisateur a déjà eu sa réponse.
- Si l'utilisateur ne suit plus le film avant l'envoi, le job ne trouve plus le suivi : il fait `return` (rien à envoyer, pas de nouvelle tentative).

Pourquoi pas `mail.sendLater` d'`@adonisjs/mail` ? Il passe par sa propre file **en mémoire**, pas par `@adonisjs/queue` : si le serveur redémarre, le mail est perdu, et le TP impose `@adonisjs/queue` pour tout le travail en arrière-plan.

Le contenu du mail est dans `app/mails/follow_confirmation_mail.ts` (une classe `BaseMail`) : sujet, version texte et version HTML. Le titre du film est échappé dans le HTML, car un titre pourrait contenir `<` ou `&`.

### 6. Le bouton sur la fiche du film

`MoviesController.show` envoie en plus `isFollowing` (l'utilisateur connecté suit-il ce film ?). Dans `show.tsx` :

| Situation | Affichage |
|---|---|
| Film déjà sorti | rien |
| Film à venir, visiteur | lien « Connectez-vous pour être averti » |
| Film à venir, connecté, pas suivi | bouton « M'avertir à la sortie » |
| Film à venir, connecté, suivi | bouton « Ne plus suivre » |

### Comment ça a été vérifié

- **Sur une copie de la base** (pour ne pas toucher aux vraies données) : un 2ᵉ suivi identique est refusé (`UNIQUE constraint failed`), et supprimer le film ou l'utilisateur supprime ses suivis.
- **Par HTTP avec un utilisateur de test** (supprimé ensuite) : suivre sans être connecté → `/login`, suivre un film déjà sorti → refusé, suivre deux fois → une seule ligne.
- **MailDev éteint** : la requête répond en 30 ms. Le worker échoue avec `ECONNREFUSED` et reprogramme le job. MailDev allumé : la tentative suivante passe et le mail arrive.
- **« Ne plus suivre »** supprime le suivi et le bouton redevient « M'avertir à la sortie ».

---

## Questions que le prof pourrait poser

- *Comment tu empêches un double suivi ?* Contrainte `unique(user_id, movie_id)` en base. Même si deux requêtes arrivent en même temps, la base refuse la 2ᵉ.
- *Pourquoi vérifier `isUpcoming` dans le contrôleur si le bouton est déjà caché ?* Le bouton n'est que l'affichage : n'importe qui peut envoyer un `POST` à la main. La règle doit être vérifiée côté serveur.
- *Que se passe-t-il si le serveur SMTP est en panne quand je clique ?* Rien côté utilisateur : la requête a seulement mis un job en file. C'est le job qui échoue et qui est réessayé plus tard.
- *Pourquoi `foreign_keys = ON` ?* SQLite n'applique pas les clés étrangères par défaut, donc sans ça le `onDelete('CASCADE')` ne fait rien.
- *À quoi sert `notified_at` ?* À l'étape 9 : on n'envoie l'alerte qu'aux suivis où il est `null`, puis on le remplit. C'est ce qui évite d'envoyer deux fois la même alerte.
- *Pourquoi un film qui sort aujourd'hui n'est plus « à venir » ?* L'alerte part le jour de la sortie : ce jour-là le film est sorti, on ne peut plus commencer à le suivre.
- *Pourquoi un scope ET un getter pour la même règle ?* Le scope filtre en SQL (plein de films d'un coup), le getter teste un film déjà chargé. Les deux sont au même endroit, dans le modèle.
