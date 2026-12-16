# Explications des étapes 1 à 6 (écrit par Claude, pour m'aider à comprendre)

> Ce fichier a été rédigé par l'IA (Claude Code) pour m'expliquer le code produit pendant la séance 1.
> Ce n'est pas mon README : le README est écrit par moi, à partir de ce que j'ai compris ici.

---

## L'idée générale

Le catalogue de films vient de TMDB. Le seeder l'importe une fois, puis les infos vieillissent (notes, popularité, dates de sortie). On veut donc :

- mettre à jour les films automatiquement chaque nuit ;
- importer les films qui sortent bientôt ;
- sans jamais faire ce travail pendant une requête HTTP (sinon la page mettrait des secondes à charger).

La solution imposée : **une file de jobs** (`@adonisjs/queue`).

### C'est quoi une file de jobs ?

Une liste de tâches à faire, rangée en base de données (table `queue_jobs`).

- Quelqu'un **ajoute** une tâche à la liste (on dit « mettre en file » ou « dispatch »).
- Un programme séparé, le **worker**, lit la liste et **exécute** les tâches une par une (ou 5 en parallèle).

Une image simple : un restaurant. Le serveur prend la commande et la pose sur le comptoir (mise en file), il ne cuisine pas. Le cuisinier (le worker) prend les commandes au comptoir et les prépare. Si un plat rate, il le refait sans refaire toute la commande.

Un **job** = une classe qui décrit une tâche (fichiers dans `app/jobs/`). Une **file** (queue) = un rayon de la liste. On en a trois : `default`, `tmdb` (tout ce qui appelle TMDB), `mails` (les emails, en séance 2).

---

## Étape 1 : installer la file

**Ce qu'on a fait**

- Installé `@adonisjs/queue` avec `node ace configure`, en choisissant le driver **database** : les jobs sont stockés dans SQLite, pas besoin de Redis.
- Le paquet exigeait `@adonisjs/core` en 7.6 minimum, le projet était en 7.5 → mise à jour de core.
- Déclaré les files `tmdb` et `mails` dans `config/queue.ts`. Sans ça, `queue:work --all-queues` n'écoute que `default` et les jobs TMDB ne seraient jamais traités (piège signalé dans les indices du sujet).
- Activé le **mode WAL** de SQLite dans `config/database.ts`. SQLite est un simple fichier. Par défaut, quand un process écrit dedans, les autres sont bloqués → erreur `database is locked`. Ici, trois process écrivent dans le même fichier (serveur, worker, commandes). WAL permet de lire pendant qu'un autre écrit, et `busy_timeout` fait attendre 5 s au lieu de planter.
- Exclu `queue_jobs` et `queue_schedules` de `database/schema.ts`. Lucid génère ce fichier à partir des tables pour créer les modèles. Les tables de la file ne sont pas des modèles de l'appli, on n'en veut pas là.
- Ajouté le script `npm run worker`.

**Les process qui tournent**

| Process | Commande | Rôle |
|---|---|---|
| Serveur HTTP | `npm run dev` | Répond aux pages. Au démarrage, **enregistre** les planifications en base. |
| Worker | `npm run worker` | Lit la file et **exécute** les jobs. Regarde aussi si une planification est arrivée à échéance. |
| (séance 2) MailDev | `npx maildev` | Faux serveur d'emails pour tester. |

Les commandes `node ace …` sont des process courts : elles se lancent, font leur travail, s'arrêtent.

**Pourquoi une file plutôt qu'un `cron` système qui lance une boucle ?**

- Le `cron` est en dehors du projet (configuré sur la machine), pas versionné avec le code.
- Une boucle : si le film n°37 plante, soit tout s'arrête, soit on perd l'info. Avec la file, chaque tâche est enregistrée, retentée toute seule, et survit à un redémarrage.
- On voit l'état de chaque tâche en base (en attente, en cours, échouée).

---

## Étape 2 : mettre à jour un film depuis TMDB

**Fichiers**

- `app/services/tmdb_service.ts` → nouvelle méthode `movie(tmdbId)` qui appelle l'endpoint « Movie details ». Si TMDB répond **404**, elle lève une erreur spéciale `TmdbMovieNotFoundError`, pour qu'on puisse la reconnaître plus tard.
- `app/models/movie.ts` → `Movie.attributesFromTmdb(film)` transforme un film au format TMDB (`release_date`, `vote_average`…) en attributs du modèle (`releaseDate` en DateTime Luxon, `voteAverage`…). Le sujet exige que cette conversion existe **une seule fois** : avant, elle était écrite dans le seeder. Maintenant le seeder, la synchro et l'import l'utilisent tous.
- `app/services/movie_sync_service.ts` → le service demandé.

**Comment marche le service (`sync(movie)`)**

1. Il demande le détail du film à TMDB.
2. `movie.merge(...)` met les nouvelles valeurs dans l'objet, **sans enregistrer**.
3. Lucid se souvient des valeurs lues en base (`$original`). Il compare tout seul : `$isDirty` = « quelque chose a changé ? », `$dirty` = « quelles colonnes ? ».
4. Rien n'a changé → on renvoie une liste vide, **aucune écriture en base**.
5. Sinon → on construit la liste `{ column, before, after }`, puis `save()`.

**Le détail `retry: 0`**

`ky` (la librairie qui fait les requêtes HTTP) réessaie toute seule en cas d'erreur serveur. On l'a désactivé pour ces appels, car c'est la file qui gère les nouvelles tentatives. Sinon on aurait deux systèmes de retry empilés et les délais ne seraient plus clairs.

---

## Étape 3 : les jobs de synchronisation

**`SyncMovieJob`** (`app/jobs/sync_movie_job.ts`) met à jour **un** film, reçu par son `id` local.

| Situation | Ce que fait le job | Pourquoi |
|---|---|---|
| Tout va bien | Appelle le service, écrit un log | |
| Film supprimé de la base entre-temps | Log + `return` | Plus rien à faire, ce n'est pas une erreur |
| 404 chez TMDB | Avertissement + `return` | Le film n'existe plus. Réessayer ne servirait à rien |
| Réseau, 5xx, 429 (trop de requêtes) | Avertissement + `throw` | Panne passagère : en relançant l'erreur, on dit à la file « réessaie plus tard » |
| Toutes les tentatives ratées | La file appelle `failed()` → log d'erreur | Échec définitif |

La règle clé : **`return` = « c'est fini, ne réessaie pas »**, **`throw` = « ça a raté, réessaie »**.

Les tentatives : 5 maximum, avec `exponentialBackoff` → le délai double à chaque fois (30 s, 1 min, 2 min, 4 min, 8 min). Ça laisse le temps à TMDB de se remettre, et ça évite de le bombarder.

**`SyncAllMoviesJob`** (`app/jobs/sync_all_movies_job.ts`) n'appelle pas TMDB. Il récupère juste les `id` de tous les films et met un `SyncMovieJob` par film dans la file (`dispatchMany`, une seule requête SQL).

**Pourquoi un job par film ?**

- Si un film plante, **seul lui** est retenté. Avec un seul gros job, on recommencerait tout le catalogue, ou on perdrait les films restants.
- Le worker peut en traiter plusieurs en même temps (`concurrency: 5`).
- Chaque film a son propre log : on sait lequel a posé problème.

**Comment ça a été testé** : sans clé TMDB, TMDB répond 401. On a mis un film de test, réduit le délai à 1 s le temps du test, et on a vu 6 essais avec des écarts croissants puis « échec définitif ». Au premier test, les retries avaient lieu mais rien ne s'affichait dans les logs : on a ajouté un `logger.warn` à chaque échec.

---

## Étape 4 : planifier la synchronisation

**Fichier** : `start/scheduler.ts`

```ts
SyncAllMoviesJob.schedule({}).id('sync-all-movies').cron('0 3 * * *').timezone('Europe/Paris').run()
```

- `cron('0 3 * * *')` = minute 0, heure 3, tous les jours.
- `.timezone('Europe/Paris')` : sans ça, c'est 3h **UTC**, donc 4h à Paris en hiver (5h en été).
- `.id('sync-all-movies')` : le serveur exécute ce fichier **à chaque démarrage**. Avec un id fixe, il met à jour la même ligne de `queue_schedules` au lieu d'en créer une nouvelle → pas de doublon.

Qui fait quoi : le **serveur** écrit la planification en base avec sa prochaine date (`next_run_at`). Le **worker** vérifie régulièrement : si `next_run_at` est passé, il met le job en file et calcule la date suivante.

**Tester sans attendre 3h** : dans TablePlus, mettre `next_run_at` dans le passé, lancer le worker → il exécute le job tout de suite et recalcule la date à demain 3h. `node ace queue:scheduler:list` affiche l'état.

---

## Étape 5 : la commande `movies:sync`

**Fichier** : `commands/movies_sync.ts`

| Commande | Ce qui se passe |
|---|---|
| `movies:sync 42` | Appelle **directement** le service (pas de file) et affiche un tableau Colonne / Avant / Après |
| `movies:sync 42 --queue` | Met un `SyncMovieJob` en file, le worker s'en occupera |
| `movies:sync --all` | Met un `SyncAllMoviesJob` en file (le même que celui de 3h) |

- `@args.string` = argument (l'id), `@flags.boolean` = option (`--queue`, `--all`).
- Erreurs (pas d'argument, id invalide, id inconnu, 404, erreur TMDB) → message clair + `this.exitCode = 1`. Le **code de sortie** est un nombre que le programme renvoie au terminal : 0 = succès, autre chose = échec. Un script qui enchaîne des commandes s'en sert pour savoir si ça a marché.
- Film déjà à jour → message « déjà à jour » au lieu d'un tableau vide.
- Les valeurs de plus de 60 caractères (synopsis) sont coupées avec `…`.
- Les modèles et services sont importés **dans** `run()` : ace charge les fichiers de commandes avant de démarrer l'appli, un import en haut du fichier casserait le chargement.

---

## Étape 6 : importer les prochaines sorties

**Fichiers** : `app/services/upcoming_import_service.ts` (l'import), `app/jobs/import_upcoming_movies_job.ts`, `commands/movies_upcoming.ts`, `start/scheduler.ts`, `database/seeders/movie_seeder.ts`.

**Comment marche l'import**

1. Appelle l'endpoint « Upcoming » avec `region=FR`, page par page, **5 pages max** (100 films) ou moins si TMDB en a moins.
2. Garde seulement les films avec `release_date >= aujourd'hui`. Comme les dates sont des chaînes `AAAA-MM-JJ`, on peut les comparer comme du texte : `"2026-12-20" > "2026-12-14"`.
3. Range les films dans une `Map` indexée par l'id TMDB : si un film apparaît sur deux pages, il n'est gardé qu'une fois.
4. Compte combien sont déjà en base → ce seront les « mis à jour », les autres sont les « ajoutés ».
5. `Movie.updateOrCreateMany('tmdbId', …)` : pour chaque film, s'il existe déjà un film avec ce `tmdb_id` il est mis à jour, sinon il est créé. C'est ça qui empêche les doublons (et `tmdb_id` est `unique` en base).

**« Aujourd'hui » à Paris** : le serveur tourne en UTC (`TZ=UTC` dans `.env`). Entre minuit et 1h à Paris, UTC est encore la veille. `Movie.today()` calcule la date en heure de Paris.

**Planification à 2h**, donc avant la synchro de 3h : les films ajoutés la nuit sont mis à jour juste après.

**Le même code partout** : le job, la commande et le seeder appellent tous `upcomingImport.import()`.

**Vérification demandée par le sujet** : compter les films à venir avant / après l'import. Test fait avec une fausse API : 0 → 6, et au 2ᵉ lancement « 0 ajouté, 6 mis à jour » avec toujours 6 films en base (aucun doublon).

---

## Questions que le prof pourrait poser

- *Que se passe-t-il si le worker est arrêté à 3h ?* La planification reste en base avec `next_run_at` dépassé : le worker la lance dès qu'il redémarre.
- *Pourquoi `return` et pas `throw` sur un 404 ?* `throw` déclencherait une nouvelle tentative, inutile puisque le film n'existe plus.
- *Où est la conversion TMDB → modèle ?* `Movie.attributesFromTmdb()`, un seul endroit.
- *Comment sais-tu ce qui a changé sur un film ?* Lucid compare les valeurs avec celles lues en base : `$dirty`.
- *Pourquoi le mode WAL ?* Plusieurs process écrivent dans le même fichier SQLite.
- *Pourquoi le serveur enregistre la planification et pas le worker ?* `start/scheduler.ts` est un preload de l'environnement `web` (voir `adonisrc.ts`).
- *Différence entre `movies:sync 42` et `movies:sync 42 --queue` ?* Le premier fait le travail tout de suite dans la commande. Le second le confie au worker : la commande se termine immédiatement.
