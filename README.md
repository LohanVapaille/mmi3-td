# Ciné Club : synchroniser le catalogue avec TMDB et alerter les utilisateurs

## 1. Lancer le projet

```bash
cp .env.example .env          # puis renseigner TMDB_API_KEY et TMDB_READ_ACCESS_TOKEN
npm install
node ace migration:run
node ace db:seed

npm run dev                   # terminal 1 : serveur HTTP (enregistre aussi les planifications)
npm run worker                # terminal 2 : worker (files default, tmdb, mails)
npx maildev                   # terminal 3 : faux serveur mail, emails sur http://localhost:1080
```

Dans `.env`, les variables mail (voir `.env.example`) : `SMTP_HOST=localhost`, `SMTP_PORT=1025`, `MAIL_FROM_NAME`, `MAIL_FROM_ADDRESS`.

Commandes :

```bash
node ace movies:sync 42           # met à jour le film 42 tout de suite
node ace movies:sync 42 --queue   # confie la mise à jour au worker
node ace movies:sync --all        # lance la mise à jour complète
node ace movies:upcoming          # importe les prochaines sorties en France
node ace movies:upcoming --queue  # confie l'import au worker
node ace queue:scheduler:list     # liste les planifications
```


## 2. Ma démarche, étape par étape

### Étape 1 : Installer la file

- **Ce que j'ai compris du besoin :** tout ce qui est long (appeler TMDB, envoyer des mails) ne doit pas se faire pendant qu'une page charge. On les met dans une file en base et c'est le worker qui les fait.
- **Comment je l'ai résolu :** j'ai installé `@adonisjs/queue` avec le driver `database`, déclaré les files `tmdb` et `mails` dans `config/queue.ts` (sinon le worker les écoute pas), et activé le mode WAL de SQLite pour éviter les `database is locked`, vu que le serveur, le worker et les commandes écrivent dans le même fichier.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** elle a vu qu'il fallait mettre `@adonisjs/core` à jour (7.6 minimum). J'ai gardé le WAL une fois que j'ai compris pourquoi, et je l'ai noté dans `AGENTS.md` avec les files.
- **Comment j'ai vérifié :** les tables de la file sont créées par la migration, et `npm run worker` démarre sans erreur.

### Étape 2 : Mettre à jour un film depuis TMDB

- **Ce que j'ai compris du besoin :** remettre un film à jour depuis TMDB, mais écrire en base seulement si quelque chose a changé, et dire quoi.
- **Comment je l'ai résolu :** `MovieSyncService` récupère le film chez TMDB, fait un `merge()` et regarde `$dirty` : Lucid sait tout seul quelles colonnes ont changé. La conversion TMDB → modèle est dans `Movie.attributesFromTmdb()`, un seul endroit pour le seeder, la synchro et l'import.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé `$dirty` plutôt que de tout comparer à la main. Elle a mis `retry: 0` sur `ky`, sinon `ky` et la file réessaient chacun de leur côté.
- **Comment j'ai vérifié :** `node ace movies:sync 10` sur un film tout juste importé me dit « déjà à jour ».

### Étape 3 : Les jobs de synchronisation

- **Ce que j'ai compris du besoin :** un job pour un film qui réessaie si TMDB plante, et un job qui lance tout le catalogue.
- **Comment je l'ai résolu :** `SyncMovieJob` fait `return` si le film n'existe plus (404 ou supprimé), parce que réessayer sert à rien, et `throw` pour une panne passagère pour que la file réessaie. `SyncAllMoviesJob` met juste un `SyncMovieJob` par film dans la file `tmdb`.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé la règle `return` = c'est fini, `throw` = réessaie. Au premier test on voyait rien dans les logs, du coup on a ajouté un `logger.warn` à chaque échec.
- **Comment j'ai vérifié :** sans clé TMDB, avec un délai baissé à 1 s juste pour tester : 6 essais de plus en plus espacés puis « échec définitif ».

### Étape 4 : Planifier la synchronisation

- **Ce que j'ai compris du besoin :** lancer la synchro toute seule chaque nuit à 3h, heure de Paris.
- **Comment je l'ai résolu :** dans `start/scheduler.ts`, avec `.cron('0 3 * * *')`, `.timezone('Europe/Paris')` (sinon c'est 3h UTC) et un `.id()` fixe (sinon chaque redémarrage du serveur crée une nouvelle planification).
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé l'id et le fuseau, et je les ai mis en règle dans `AGENTS.md`.
- **Comment j'ai vérifié :** j'ai mis `next_run_at` dans le passé et lancé le worker : le job part direct et la date passe au lendemain 3h.

### Étape 5 : La commande `movies:sync`

- **Ce que j'ai compris du besoin :** pouvoir mettre à jour un film à la main, tout de suite ou via le worker.
- **Comment je l'ai résolu :** `movies:sync 42` appelle le service et affiche un tableau avant / après, `--queue` passe par le worker, `--all` lance tout le catalogue. Pour chaque erreur j'affiche un message clair et je mets `exitCode = 1`.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé les messages lisibles au lieu d'une pile d'appels. Les imports sont dans `run()` parce que ace charge les commandes avant de démarrer l'appli.
- **Comment j'ai vérifié :** avec un id valide, un id inconnu, `abc` et sans argument : message clair à chaque fois, et `echo $?` renvoie 1 quand ça plante.

### Étape 6 : Importer les prochaines sorties

- **Ce que j'ai compris du besoin :** importer chaque nuit les films qui sortent bientôt en France, sans faire de doublon.
- **Comment je l'ai résolu :** `UpcomingImportService` lit 5 pages max et garde les films qui sortent aujourd'hui ou après. `updateOrCreateMany('tmdbId', …)` met à jour un film déjà connu au lieu de le recréer. C'est planifié à 2h, avant la synchro de 3h.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** un seul service pour le job, la commande et le seeder. Et `Movie.today()` pour avoir la date à Paris, parce que le serveur est en UTC.
- **Comment j'ai vérifié :** 0 → 6 films à venir après l'import, et en relançant « 0 ajouté, 6 mis à jour », donc pas de doublon.

### Étape 7 : La section « Prochainement au cinéma »

- **Ce que j'ai compris du besoin :** un rail avec les 6 prochaines sorties, la date à la place de la note, pas de « Tout voir », et la bannière qui montre jamais un film pas encore sorti.
- **Comment je l'ai résolu :** deux scopes dans `Movie`, `upcoming` et `released`. Le rail utilise `upcoming()`, la bannière `released()`. Le transformer renvoie « Sortie le 21 décembre 2026 » et `MovieRail` a une option pour cacher « Tout voir ».
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé les scopes dans le modèle pour avoir la règle « sorti ou pas » à un seul endroit. Elle a vu que « Dernières sorties » utilisait `DateTime.now()` en UTC, on l'a corrigé.
- **Comment j'ai vérifié :** les 6 films du rail sont bien les 6 prochaines sorties, dans l'ordre, et la bannière montre un film déjà sorti.

### Étape 8 : Suivre un film à venir

- **Ce que j'ai compris du besoin :** un utilisateur connecté suit un film pas encore sorti et reçoit un mail de confirmation, sans que la page attende le mail.
- **Comment je l'ai résolu :**
  - une table `movie_follows` avec une contrainte `unique(user_id, movie_id)` pour que la base empêche le double suivi, et `onDelete('CASCADE')` pour supprimer les suivis avec le film ou l'utilisateur ;
  - le getter `isUpcoming` dans `Movie`, utilisé par le bouton et revérifié par le contrôleur ;
  - le contrôleur met juste un job dans la file `mails`, c'est le worker qui envoie le mail.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** pas de `mail.sendLater`, il utilise sa propre file en mémoire et pas `@adonisjs/queue`. Elle a aussi vu que SQLite ignore les clés étrangères si on met pas `foreign_keys = ON`.
- **Comment j'ai vérifié :** MailDev éteint, la page répond quand même direct et le job est reprogrammé. MailDev relancé, le mail arrive. Le double suivi est refusé par la base.

### Étape 9 : Alerter le jour de la sortie

- **Ce que j'ai compris du besoin :** chaque matin, envoyer un mail à ceux qui suivent un film qui sort ce jour-là. Une seule fois par alerte, et sans passer par une requête HTTP.
- **Comment je l'ai résolu :**
  - `ReleaseAlertService.pending()` : les suivis avec `notified_at` vide dont le film est sorti (scope `released`), aujourd'hui ou avant, pour rattraper un passage manqué ;
  - `SendReleaseAlertsJob` met un `SendReleaseAlertJob` par suivi dans la file `mails`, avec `dispatch` + `.dedup()` ;
  - `SendReleaseAlertJob` vérifie que le suivi existe, qu'il est pas déjà notifié et que le film est sorti, envoie `ReleaseAlertMail`, puis remplit `notified_at` ;
  - planifié à 8h, heure de Paris, dans `start/scheduler.ts`.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé les deux jobs, comme à l'étape 3. L'IA a vu que `.dedup()` marche pas avec `dispatchMany`, et qu'il faut remplir `notified_at` après l'envoi, pas avant. Ces deux règles sont dans `AGENTS.md`.
- **Comment j'ai vérifié :** `next_run_at` mis dans le passé, puis worker lancé : le job s'exécute et la prochaine date passe au lendemain 8h.

## 3. Mon agent IA

### `AGENTS.md`

`AGENTS.md` sert à donner à l'agent le contexte du projet : la stack, où ranger les fichiers, les commandes, les contraintes du TP et ce qu'il a pas le droit de faire (lire le `.env`, modifier une migration déjà jouée…). Il le lit au début de chaque session, donc j'ai pas besoin de tout réexpliquer à chaque fois.

`CLAUDE.md` contient juste `@AGENTS.md`. Claude Code lit `CLAUDE.md` et d'autres agents lisent `AGENTS.md`, donc avec cet import j'ai un seul fichier à tenir à jour.

Je l'ai complété au fur et à mesure, à chaque fois qu'un piège est apparu (on le voit dans les commits, il y a un `docs(agents)` après chaque `feat`) :

- étape 1 : la commande du worker, les files à déclarer dans `config/queue.ts` (sinon le worker les écoute pas), le mode WAL, les tables de la file exclues du schéma ;
- étape 2 : la conversion TMDB → modèle seulement dans `Movie.attributesFromTmdb()`, et `retry: 0` pour `ky` dans les jobs (sinon deux retries l'un sur l'autre) ;
- étape 3 : les conventions des jobs (`name`, `queue`, `retry`, logs, `failed()`), et `return` au lieu de `throw` quand ça sert à rien de réessayer ;
- étape 4 : les planifications seulement dans `start/scheduler.ts`, avec un `.id()` fixe (sinon doublon à chaque redémarrage) et `.timezone('Europe/Paris')`, plus comment tester ;
- étape 5 : les règles des commandes ace (`startApp`, imports dans `run()`, `logger.error` + `exitCode = 1`) ;
- étape 6 : `Movie.today()` au lieu de `DateTime.now()` (le serveur est en UTC), et les imports toujours avec `updateOrCreateMany('tmdbId', …)` ;
- étapes 7 et 8 : la règle « à venir / sorti » seulement dans `Movie` (`isUpcoming`, scopes `upcoming` / `released`), un mail part toujours depuis un job de la file `mails` (jamais `mail.send` ni `mail.sendLater` dans un contrôleur), et `foreign_keys = ON` pour SQLite ;
- étape 9 : `notified_at` rempli seulement après un envoi réussi, et `.dedup()` qui marche seulement avec `dispatch`.

### Skills

J'ai pas créé de skill. Les règles du projet tiennent dans `AGENTS.md`, et chaque étape du TP était différente, donc il y avait pas vraiment de tâche qui se répétait.

Une skill qui aurait pu servir : `new-job`, avec comme description : *« Crée un job @adonisjs/queue dans app/jobs/ en respectant les conventions du projet : name explicite, file déclarée dans config/queue.ts, retry avec exponentialBackoff, logs via le logger, return sur une erreur à ne pas retenter, méthode failed() ; puis indique comment le tester avec le worker. »* Elle serait utile en séance 2 pour les jobs de la file `mails`.

## 4. Mes réponses aux questions « À savoir expliquer »

### Étape 1 : quels process tournent ? Qui enregistre une planification, qui l'exécute ? Pourquoi une file plutôt qu'une boucle lancée par un `cron` système ?

Il y a deux process qui tournent tout le temps : le serveur HTTP (`npm run dev`) et le worker (`npm run worker`). Les commandes `node ace …` se lancent, font leur truc et s'arrêtent. En séance 2 il y aura aussi MailDev.

C'est le **serveur qui enregistre** la planification : `start/scheduler.ts` est chargé au démarrage de l'environnement `web` (`adonisrc.ts`), et à chaque démarrage il écrit une ligne dans `queue_schedules` avec la date de la prochaine exécution (`next_run_at`). C'est le **worker qui l'exécute** : il vérifie régulièrement si `next_run_at` est passé, et si oui il met le job en file, l'exécute et calcule la date d'après. Si le worker est éteint à 3h, la planification reste en base et il la lance dès qu'il redémarre.

Pourquoi une file plutôt qu'un `cron` système avec une boucle :

- le `cron` se configure sur la machine, il est pas versionné avec le code ;
- avec une boucle, si un film plante, soit tout s'arrête, soit on perd l'erreur. Avec la file, chaque tâche est en base, elle est réessayée toute seule et elle survit à un redémarrage ;
- on peut voir où en est chaque tâche (en attente, en cours, ratée).

### Étape 3 : pourquoi un job par film plutôt qu'un seul job qui boucle sur tout le catalogue ?

- Si un film plante, on réessaie seulement lui. Avec un seul gros job, il faudrait tout recommencer ou on perdrait les films d'après.
- Le worker peut traiter plusieurs films en même temps (`concurrency: 5`).
- Chaque film a ses propres logs, donc on voit direct lequel pose problème.
- Un petit job ne bloque pas le worker longtemps.

### Étape 9 : pourquoi « ne jamais ralentir la requête HTTP » est respecté par construction pour l'alerte du jour J ?

**Le déclenchement :** la planification `send-release-alerts`, exécutée par le worker. 8h parce que c'est après l'import (2h) et la synchro (3h), donc les dates sont à jour, et c'est une heure normale pour recevoir un mail.

**Deux jobs :** si un mail rate, la file réessaie seulement celui-là, sans renvoyer les autres.

**Pas de doublon, trois protections :**

1. `pending()` prend seulement les suivis avec `notified_at` vide ;
2. `.dedup()` empêche de remettre en file un suivi qui y est déjà ;
3. le job revérifie `notified_at` juste avant d'envoyer.

**Par construction :** aucune route n'appelle ce code. Le serveur enregistre juste la planification, tout le reste se passe dans le worker. Une requête HTTP peut donc pas attendre une alerte.

## 5. Schéma : parcours d'une alerte de sortie

```
[Navigateur]  clic « M'avertir à la sortie »
     │
     ▼
[Serveur HTTP]  POST /movies/:id/follow
     │  crée le suivi (notified_at vide)
     │  met SendFollowConfirmationJob dans la file mails
     │  répond tout de suite
     ▼
[Worker]  SendFollowConfirmationJob ──► mail de confirmation

     ... jour de la sortie, 8h (planification) ...

[Worker]  SendReleaseAlertsJob
     │  cherche les suivis pas notifiés dont le film est sorti
     │  met 1 SendReleaseAlertJob par suivi dans la file mails
     ▼
[Worker]  SendReleaseAlertJob ──► mail « sort aujourd'hui »
     │  succès : notified_at rempli
     │  échec  : la file réessaie
     ▼
[Utilisateur]  reçoit l'email
```

Le serveur HTTP n'envoie jamais de mail : c'est toujours le worker.

## 6. Ce qui m'a posé problème

- L'installation de `@adonisjs/queue` : il fallait une version de `@adonisjs/core` plus récente que celle du projet.
- Tester sans clé TMDB : TMDB répond 401, et j'ai dû baisser le délai des retries juste pour le test, sinon il fallait attendre plusieurs minutes pour voir les tentatives.
- Au premier test, les retries se faisaient mais il y avait rien dans les logs, donc on avait l'impression que rien ne se passait.
- Le fuseau horaire : le serveur est en UTC, donc « aujourd'hui » et l'heure de la planification sont décalés si on ne met pas `Europe/Paris`.

## 7. Ce que je n'ai pas compris ou pas terminé

- L'étape 10 (commande `notify:movie-releases`) n'est pas encore faite. J'ai préféré m'attarder sur la rédaction complète du readme en comprenant chaque point.
