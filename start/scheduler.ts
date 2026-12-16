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

import ImportUpcomingMoviesJob from '#jobs/import_upcoming_movies_job'
import SendReleaseAlertsJob from '#jobs/send_release_alerts_job'
import SyncAllMoviesJob from '#jobs/sync_all_movies_job'

const TIMEZONE = 'Europe/Paris'

/**
 * Import des prochaines sorties en France, chaque nuit à 2h (heure de Paris),
 * AVANT la synchronisation de 3h : les films ajoutés sont ainsi synchronisés
 * dans la foulée.
 */
await ImportUpcomingMoviesJob.schedule({})
  .id('import-upcoming-movies')
  .cron('0 2 * * *')
  .timezone(TIMEZONE)
  .run()

/**
 * Synchronisation complète du catalogue, chaque nuit à 3h (heure de Paris).
 */
await SyncAllMoviesJob.schedule({}).id('sync-all-movies').cron('0 3 * * *').timezone(TIMEZONE).run()

/**
 * Alertes de sortie, chaque matin à 8h (heure de Paris) : APRÈS la synchro
 * de 3h, pour s'appuyer sur des dates de sortie à jour.
 */
await SendReleaseAlertsJob.schedule({})
  .id('send-release-alerts')
  .cron('0 8 * * *')
  .timezone(TIMEZONE)
  .run()
