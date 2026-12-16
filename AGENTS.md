# AGENTS.md

Projet « Ciné Club » : catalogue de films importé depuis TMDB. TP MMI3 : synchroniser le catalogue avec TMDB et alerter les utilisateurs.

## Stack

- AdonisJS 7 (TypeScript, ESM, Node >= 24), Lucid ORM, SQLite (`tmp/db.sqlite3`, driver `better-sqlite3`)
- Front : Inertia + React (`inertia/`), transformers dans `app/transformers/`
- Appels TMDB : `ky`, via `app/services/tmdb_service.ts` (singleton exporté par défaut)
- Dates : Luxon. `release_date` est une chaîne `AAAA-MM-JJ` côté TMDB et une `DateTime` côté modèle

## Organisation

- Services : `app/services/<nom>_service.ts`
- Jobs : `app/jobs/<nom>_job.ts` (files `tmdb` et `mails`). Chaque job : `name` explicite, `queue`, `retry` avec `exponentialBackoff`, logs via `@adonisjs/core/services/logger`, méthode `failed()` qui logue l'échec définitif
- Une erreur à ne pas retenter (404, film supprimé) : on logue et on `return`, on ne relance pas l'erreur
- Commandes ace : `commands/<namespace>_<nom>.ts`, `startApp: true`, modèles / services / jobs importés dynamiquement dans `run()`. Toute erreur : `this.logger.error(...)` + `this.exitCode = 1` (jamais de pile d'appels brute)
- Imports par alias (`#models/*`, `#services/*`…), voir `package.json` > `imports`

## Commandes

- Serveur : `npm run dev` (enregistre aussi les planifications de `start/scheduler.ts`)
- Worker : `npm run worker` (= `node ace queue:work --all-queues`, écoute `default`, `tmdb`, `mails`). À lancer dans un 2ᵉ terminal
- Migrations : `node ace migration:run` · seed : `node ace db:seed`
- Typecheck : `npm run typecheck` (les erreurs dans `providers/api_provider.ts` et `reviews_controller.ts` existaient déjà)
- Tests : `npm test`

## Contraintes du TP

- Tout le travail en arrière-plan passe par `@adonisjs/queue` (driver database) : jobs + planification.
  Interdit : `cron` système, `node-cron`, `setInterval`, traitement lancé pendant une requête HTTP.
- Toute nouvelle file doit être déclarée dans `config/queue.ts` > `queues`, sinon le worker ne l'écoute pas.
- SQLite est en mode WAL (`config/database.ts`) car serveur, worker et commandes écrivent dans le même fichier. `foreign_keys = ON` y est aussi activé : sans lui, SQLite ignore les clés étrangères et les `onDelete('CASCADE')`.
- Les tables `queue_jobs` / `queue_schedules` sont exclues de `database/schema.ts` (`schemaGeneration.excludeTables`).
- Emails : `@adonisjs/mail`, SMTP vers MailDev en local (`npx maildev` : SMTP 1025, interface http://localhost:1080). Classes d'email dans `app/mails/`. Un email part TOUJOURS depuis un job de la file `mails` (`mail.send` dans le job) : jamais `mail.send` ni `mail.sendLater` dans un contrôleur.
- Fuseau horaire : toujours `Europe/Paris` pour les planifications et pour calculer « aujourd'hui ». « Aujourd'hui » = `Movie.today()`, jamais `DateTime.now()` directement (le serveur tourne en `TZ=UTC`).
- Film « à venir » / « sorti » : getter `movie.isUpcoming` pour un film chargé (contrôleur, affichage, email) et scopes `Movie.upcoming` / `Movie.released` pour les requêtes, tous dans `app/models/movie.ts`. Ne jamais réécrire cette condition ailleurs.
- Alertes de sortie : `movie_follows.notified_at` n'est rempli QU'APRÈS un envoi réussi (jamais avant : un échec définitif doit pouvoir repartir au passage suivant). Anti-doublon dans la file : `.dedup({ id })` ne marche qu'avec `dispatch` (pas `dispatchMany`) ; sans `ttl`, il bloque tant que le job existe (attente, tentatives).
- Imports TMDB : toujours `Movie.updateOrCreateMany('tmdbId', …)` (clé unique `tmdb_id`) pour ne jamais créer de doublon.
- Planifications : uniquement dans `start/scheduler.ts`, toujours avec `.id('<nom-fixe>')` (sinon doublon à chaque redémarrage) et `.timezone('Europe/Paris')`. Pour tester : mettre `next_run_at` dans le passé dans `queue_schedules`, puis lancer le worker.
- La conversion « film TMDB → attributs du modèle » n'existe qu'à un seul endroit : `Movie.attributesFromTmdb()` (`app/models/movie.ts`). Ne jamais la réécrire ailleurs.
- Les appels TMDB faits depuis un job passent `retry: 0` à ky : les nouvelles tentatives sont gérées par la file, pas par ky.

## Conventions

- Commentaires en français
- Commits : Conventional Commits en anglais, `type(scope): message` (ex. `feat(movies): ...`)

## Interdits

- Ne jamais lire, afficher ni commiter `.env` (clés TMDB)
- Ne pas modifier une migration déjà jouée : en créer une nouvelle
- Ne jamais commiter `.claude/settings.local.json`
