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

- **Ce que j'ai compris du besoin :** en gros, tout ce qui prend du temps (appeler TMDB, envoyer des mails) ne doit pas se faire pendant qu'un utilisateur charge une page. On met la tâche dans une file en base, et c'est un autre process, le worker, qui s'en occupe.
- **Comment je l'ai résolu :** j'ai installé `@adonisjs/queue` avec `node ace configure` en choisissant `database`. Ça crée une migration pour les tables `queue_jobs` et `queue_schedules`. Ensuite :
  - j'ai déclaré les files `tmdb` et `mails` dans `config/queue.ts`, sinon `queue:work --all-queues` écoute seulement `default` et les jobs TMDB restent bloqués ;
  - j'ai activé le mode WAL (+ `busy_timeout`) de SQLite dans `config/database.ts`, parce que le serveur, le worker et les commandes écrivent tous dans le même fichier et ça donne des `database is locked` sinon ;
  - j'ai exclu `queue_jobs` et `queue_schedules` de `database/schema.ts`, vu que ce ne sont pas des modèles de l'appli ;
  - j'ai ajouté le script `npm run worker`, et `start/scheduler.ts` est chargé au démarrage du serveur (preload `web` dans `adonisrc.ts`).
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** l'IA a remarqué que le paquet voulait `@adonisjs/core` 7.6 minimum alors qu'on était en 7.5, donc on a mis core à jour. Elle a aussi proposé le mode WAL et l'exclusion des tables de la file. Je les ai gardés une fois que j'ai compris le problème des plusieurs process sur un seul fichier SQLite. Après ça j'ai noté dans `AGENTS.md` la commande du worker, le fait qu'il faut déclarer les files et le mode WAL, pour que l'agent ne l'oublie pas la prochaine fois.
- **Comment j'ai vérifié :** `node ace migration:run` crée bien les tables, et `npm run worker` se lance sans erreur et écoute les trois files.

### Étape 2 : Mettre à jour un film depuis TMDB

- **Ce que j'ai compris du besoin :** les films importés par le seeder ne bougent plus après, alors que chez TMDB la note, la popularité ou la date de sortie changent. Il faut un service qui va rechercher le film chez TMDB, qui enregistre seulement si quelque chose a changé, et qui dit quoi. Et la conversion « film TMDB → modèle » doit être écrite à un seul endroit.
- **Comment je l'ai résolu :**
  - dans `tmdb_service.ts`, j'ai ajouté `movie(tmdbId)` (l'endpoint « Movie details »). Si TMDB répond 404, ça lance une erreur à part, `TmdbMovieNotFoundError`, pour qu'on puisse la reconnaître après ;
  - j'ai déplacé la conversion, qui était dans le seeder, dans `Movie.attributesFromTmdb()` (`app/models/movie.ts`). Maintenant le seeder, la synchro et l'import passent tous par là ;
  - `MovieSyncService.sync(movie)` fait un `movie.merge(...)`, qui remplit le modèle sans sauvegarder. Lucid compare tout seul avec ce qu'il y avait en base (`$isDirty`, `$dirty`). Si rien n'a changé, on n'écrit rien et on renvoie une liste vide. Sinon on renvoie la liste des colonnes avec avant / après, et on fait le `save()`.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé `$dirty`, c'est plus simple que de comparer chaque colonne à la main. L'IA a aussi mis `retry: 0` sur `ky` pour les appels faits dans un job. Sinon `ky` réessaie de son côté et la file réessaie aussi, ça fait deux retries l'un sur l'autre. J'ai ajouté ces deux règles (conversion seulement dans `attributesFromTmdb`, `retry: 0`) dans `AGENTS.md`.
- **Comment j'ai vérifié :** `node ace movies:sync 10` sur un film qui venait d'être importé : ça me dit « déjà à jour », donc rien n'est réécrit en base quand rien n'a changé. Quand une colonne change, la commande affiche le tableau avant / après.

### Étape 3 : Les jobs de synchronisation

- **Ce que j'ai compris du besoin :** un job qui met à jour un film et qui réessaie si TMDB plante, et un autre job qui lance la mise à jour de tout le catalogue.
- **Comment je l'ai résolu :**
  - `SyncMovieJob` (file `tmdb`, 5 tentatives, `exponentialBackoff` entre 30 s et 10 min) appelle le service. Si le film a été supprimé de la base ou si TMDB répond 404, je logue et je fais `return`, ça sert à rien de réessayer. Pour une erreur réseau, une 5xx ou une 429, je logue et je fais `throw`, et la file réessaiera plus tard. Quand toutes les tentatives ont raté, `failed()` logue l'échec définitif ;
  - `SyncAllMoviesJob` n'appelle pas TMDB du tout. Il récupère les `id` des films et met un `SyncMovieJob` par film dans la file avec `dispatchMany` (une seule requête SQL).
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** l'IA m'a expliqué la règle `return` = « c'est fini, réessaie pas » et `throw` = « ça a raté, réessaie », je l'ai gardée. Au premier test, les retries se faisaient mais on voyait rien dans les logs, donc on a rajouté un `logger.warn` à chaque échec. J'ai ensuite mis les conventions des jobs (`name`, `queue`, `retry`, `failed()`, logs) dans `AGENTS.md`.
- **Comment j'ai vérifié :** sans clé TMDB valide, TMDB renvoie 401. Avec un film de test et le délai baissé à 1 s juste pour le test, j'ai vu dans les logs du worker 6 essais de plus en plus espacés, puis « échec définitif ». J'ai remis le vrai délai après.

### Étape 4 : Planifier la synchronisation

- **Ce que j'ai compris du besoin :** la mise à jour complète doit se lancer toute seule chaque nuit à 3h (heure de Paris), sans `cron` système.
- **Comment je l'ai résolu :** dans `start/scheduler.ts` : `SyncAllMoviesJob.schedule({}).id('sync-all-movies').cron('0 3 * * *').timezone('Europe/Paris').run()`. Sans `.timezone`, ça serait 3h UTC, donc 4h ou 5h chez nous. Et sans un `.id` fixe, chaque redémarrage du serveur rajouterait une ligne dans `queue_schedules`.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé l'id fixe et le fuseau, et je les ai mis en règle dans `AGENTS.md` avec la façon de tester, pour que les prochaines planifications les aient aussi.
- **Comment j'ai vérifié :** `node ace queue:scheduler:list` montre bien la planification. Pour pas attendre 3h du matin, j'ai mis `next_run_at` dans le passé dans `queue_schedules` et j'ai lancé le worker : il a exécuté le job direct et a recalculé la date pour le lendemain 3h.

### Étape 5 : La commande `movies:sync`

- **Ce que j'ai compris du besoin :** pouvoir mettre à jour un film à la main, soit tout de suite soit en passant par le worker, et pouvoir lancer la mise à jour de tout le catalogue.
- **Comment je l'ai résolu :** dans `commands/movies_sync.ts` :
  - `movies:sync 42` appelle directement le service et affiche un tableau Colonne / Avant / Après (je coupe les valeurs de plus de 60 caractères, sinon le synopsis casse tout), ou « déjà à jour » ;
  - `--queue` met un `SyncMovieJob` dans la file, et `--all` met un `SyncAllMoviesJob` ;
  - pour chaque erreur (pas d'argument, id pas valide ou inconnu, 404, erreur TMDB), j'affiche un message clair avec `this.logger.error` et je mets `this.exitCode = 1` ;
  - les modèles, services et jobs sont importés dans `run()`, parce que ace charge les commandes avant que l'appli soit démarrée.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé les messages d'erreur lisibles plutôt qu'une grosse pile d'appels, et le code de sortie à 1. Les règles des commandes (nom du fichier, `startApp: true`, imports dans `run()`, gestion des erreurs) sont dans `AGENTS.md` depuis cette étape.
- **Comment j'ai vérifié :** j'ai testé les différents cas : un id valide (`10`, « déjà à jour »), un id qui existe pas (`1`, `9999` : « Aucun film avec l'identifiant… »), un id qui n'est pas un nombre (`abc`), et sans argument. À chaque erreur j'ai un message clair, et `echo $?` renvoie bien 1 (0 quand ça marche).

### Étape 6 : Importer les prochaines sorties

- **Ce que j'ai compris du besoin :** récupérer les films qui vont sortir en France, chaque nuit, sans jamais créer de doublon, et en gardant que ceux qui sortent aujourd'hui ou après.
- **Comment je l'ai résolu :**
  - `tmdb.upcoming(page)` appelle l'endpoint « Upcoming » avec `region=FR` ;
  - `UpcomingImportService.import()` lit 5 pages max (100 films), ou moins si TMDB en a moins. Je garde les films avec `release_date >= aujourd'hui`. Comme les dates sont au format `AAAA-MM-JJ`, on peut les comparer comme du texte. Je les mets dans une `Map` avec l'id TMDB comme clé, comme ça si un film est sur deux pages il compte qu'une fois ;
  - `Movie.updateOrCreateMany('tmdbId', …)` met à jour les films déjà en base et crée les autres. Pas de doublon possible, `tmdb_id` est unique ;
  - `Movie.today()` donne la date d'aujourd'hui à Paris. Le serveur tourne en UTC, donc entre minuit et 1h à Paris il serait encore la veille ;
  - le job `ImportUpcomingMoviesJob` est planifié à 2h, donc avant la synchro de 3h : les films ajoutés sont mis à jour juste après. Le job, la commande `movies:upcoming` et le seeder utilisent tous le même service.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** j'ai gardé l'idée d'avoir un seul service pour le job, la commande et le seeder, et l'horaire de 2h. J'ai rajouté deux règles dans `AGENTS.md` : toujours `Movie.today()` et jamais `DateTime.now()` directement, et toujours importer avec `updateOrCreateMany('tmdbId', …)`.
- **Comment j'ai vérifié :** j'ai compté les films à venir avant et après l'import. Avec une fausse API, je suis passé de 0 à 6 films. En relançant, j'ai eu « 0 ajouté, 6 mis à jour » et toujours 6 films en base, donc pas de doublon.

### Étape 7 : La section « Prochainement au cinéma »

- **Ce que j'ai compris du besoin :** ajouter un rail sur l'accueil avec les 6 prochains films à sortir, du plus proche au plus lointain. Pour ces films, on affiche la date de sortie àla place de l'année et de la note (parcequ'une note avant la sortie ça veut rien dire), sans lien « Tout voir ». Et la bannière « À l'affiche » ne doit jamais mettre en avant un film pas encore sorti.
- **Comment je l'ai résolu :**
  - dans `app/models/movie.ts`, j'ai ajouté deux scopes : `upcoming` (date de sortie après aujourd'hui) et `released` (aujourd'hui ou avant). Les deux utilisent `Movie.today()`, donc l'heure de Paris. J'ai choisi qu'un film qui sort aujourd'hui compte comme sorti ;
  - dans `HomeController`,`upcoming()` triée par date croissante et limitée à 6. La bannière et « Dernières sorties » passent par `released()`. Avant, « Dernières sorties » utilisait `DateTime.now()`, ce qui est en UTC ;
  - dans le transformer, une variante `toUpcoming` qui renvoie un `releaseLabel` du style « Sortie le 21 décembre 2026 » (avec « 1er » pour le premier du mois), formaté côté serveur avec Luxon en français ;
  - `MovieCard` affiche `releaseLabel` s'il existe, sinon l'année et la note comme avant. `MovieRail` a une option `showAllLink` (vraie par défaut) que je mets à `false` pour ce rail. S'il n'y a aucun film à venir, le rail est vide et `MovieRail` n'affiche rien.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** l'IA a proposé les scopes dans le modèle plutôt que de réécrire la condition sur la date dans le contrôleur, je l'ai gardé parce que l'étape 8 demande que la règle « pas encore sorti » soit écrite à un seul endroit. Elle a aussi remarqué que « Dernières sorties » utilisait `DateTime.now()` au lieu de `Movie.today()`, contrairement à la règle de `AGENTS.md`, et on l'a corrigé.
- **Comment j'ai vérifié :** j'ai comparé les props envoyées à la page d'accueil avec la base : les 6 films du rail sont bien les 6 prochaines sorties dans l'ordre (le premier sort le 21 décembre), avec le bon texte. La bannière montre un film sorti le 11 décembre. `npm run typecheck` ne montre que les deux erreurs qui existaient déjà.

### Étape 8 : Suivre un film à venir

- **Ce que j'ai compris du besoin :** un utilisateur connecté peut cliquer sur « M'avertir à la sortie » sur la fiche d'un film pas encore sorti, pour recevoir un mail le jour de la sortie (étape 9). Quand il suit un film, il reçoit tout de suite un mail de confirmation, mais la page ne doit pas attendre l'envoi : si le serveur mail est en panne, la requête doit quand même marcher.
- **Comment je l'ai résolu :**
  - `node ace add @adonisjs/mail --transports=smtp` : ça crée `config/mail.ts` et ajoute les variables `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM_*` dans `.env` et `start/env.ts` ;
  - une migration `movie_follows` avec `user_id`, `movie_id` et `notified_at` (vide tant que l'alerte n'est pas partie). Les deux clés étrangères ont `onDelete('CASCADE')`, donc si on supprime un utilisateur ou un film, ses suivis partent avec. Une contrainte `unique(user_id, movie_id)` fait que c'est la base qui empêche de suivre deux fois le même film ;
  - j'ai dû activer `foreign_keys = ON` dans `config/database.ts`, parce que SQLite ignore les clés étrangères par défaut et le cascade ne marchait pas sans ;
  - la règle « pas encore sorti » est dans `Movie` : le getter `isUpcoming` (pour le contrôleur, l'affichage et le mail) à côté des scopes `upcoming` / `released` de l'étape 7 ;
  - `MovieFollowsController` avec deux routes dans le groupe `auth` : `POST /movies/:id/follow` et `DELETE /movies/:id/follow`. Le serveur revérifie `movie.isUpcoming` et refuse un film déjà sorti même si on envoie la requête à la main. Si la contrainte unique bloque (double clic), j'affiche juste « Vous suivez déjà ce film » ;
  - le contrôleur ne fait que mettre un `SendFollowConfirmationJob` dans la file `mails`. C'est le worker qui envoie le mail (`app/mails/follow_confirmation_mail.ts`) et qui réessaie si le SMTP ne répond pas ;
  - sur la fiche du film, le bouton « M'avertir à la sortie » ou « Ne plus suivre » s'affiche seulement si `movie.isUpcoming`. Un visiteur pas connecté voit à la place un lien pour se connecter.
- **Ce que l'IA m'a proposé / ce que j'ai gardé, refusé ou corrigé :** `@adonisjs/mail` a un `mail.sendLater`, mais il passe par sa propre file en mémoire, pas par `@adonisjs/queue`. On a donc fait notre propre job dans la file `mails`, comme le demande le TP. L'IA a aussi vu que le cascade ne marcherait pas sans `foreign_keys = ON`, et elle a remplacé le nom « Acme » mis par défaut dans `config/mail.ts`. J'ai ajouté les règles sur les emails, `isUpcoming` et `foreign_keys` dans `AGENTS.md`.
- **Comment j'ai vérifié :**
  - sur une copie de la base : un 2ᵉ suivi du même film est refusé (`UNIQUE constraint failed`), et supprimer le film ou l'utilisateur supprime ses suivis ;
  - avec un utilisateur de test : suivre sans être connecté renvoie vers `/login`, suivre un film déjà sorti est refusé, suivre deux fois ne crée qu'une ligne ;
  - MailDev éteint : la requête répond quand même en quelques millisecondes, le job échoue avec `ECONNREFUSED` et la file le reprogramme. Après avoir lancé MailDev, la tentative suivante passe et le mail « Vous suivez « Sommes-nous seules dans l'univers ? » » arrive ;
  - « Ne plus suivre » supprime le suivi et le bouton redevient « M'avertir à la sortie ».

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
- étape 6 : `Movie.today()` au lieu de `DateTime.now()` (le serveur est en UTC), et les imports toujours avec `updateOrCreateMany('tmdbId', …)`.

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

À rédiger (séance 2)

## 5. Schéma : parcours d'une alerte de sortie

À faire (séance 2)

## 6. Ce qui m'a posé problème

- L'installation de `@adonisjs/queue` : il fallait une version de `@adonisjs/core` plus récente que celle du projet.
- Tester sans clé TMDB : TMDB répond 401, et j'ai dû baisser le délai des retries juste pour le test, sinon il fallait attendre plusieurs minutes pour voir les tentatives.
- Au premier test, les retries se faisaient mais il y avait rien dans les logs, donc on avait l'impression que rien ne se passait.
- Le fuseau horaire : le serveur est en UTC, donc « aujourd'hui » et l'heure de la planification sont décalés si on ne met pas `Europe/Paris`.

## 7. Ce que je n'ai pas compris ou pas terminé

- Les étapes 9 (alertes le jour de la sortie) et 10 (commande `notify:movie-releases`) ne sont pas encore faites.
