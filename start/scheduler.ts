/*
|--------------------------------------------------------------------------
| Scheduler
|--------------------------------------------------------------------------
|
| Planifications de @adonisjs/queue. Ce fichier est chargé au démarrage du
| serveur HTTP (preload "web" dans adonisrc.ts) : il ENREGISTRE chaque
| planification en base (table queue_schedules). C'est le worker qui les
| EXÉCUTE quand leur échéance arrive.
|
| Chaque planification a un id fixe : au redémarrage du serveur, la ligne
| existante est mise à jour (upsert) au lieu d'être dupliquée.
|
| Fuseau : toujours Europe/Paris (sinon l'heure serait en UTC).
|
*/

import SyncAllMoviesJob from '#jobs/sync_all_movies_job'

const TIMEZONE = 'Europe/Paris'

/**
 * Synchronisation complète du catalogue, chaque nuit à 3h (heure de Paris).
 */
await SyncAllMoviesJob.schedule({}).id('sync-all-movies').cron('0 3 * * *').timezone(TIMEZONE).run()
