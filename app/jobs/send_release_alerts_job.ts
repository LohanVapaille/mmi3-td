import SendReleaseAlertJob from '#jobs/send_release_alert_job'
import releaseAlerts from '#services/release_alert_service'
import logger from '@adonisjs/core/services/logger'
import { Job, exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

/**
 * Alertes de sortie du jour : planifié chaque matin à 8h (heure de Paris),
 * aussi lancé par la commande notify:movie-releases.
 *
 * Ce job n'envoie aucun email lui-même : il met en file UN SendReleaseAlertJob
 * par alerte à envoyer. Un email en échec est ainsi retenté sans renvoyer
 * les autres.
 */
export default class SendReleaseAlertsJob extends Job<Record<string, never>> {
  static options: JobOptions = {
    name: 'SendReleaseAlertsJob',
    queue: 'mails',
    retry: {
      maxRetries: 3,
      backoff: exponentialBackoff({ baseDelay: '1m', maxDelay: '10m' }),
    },
  }

  async execute() {
    const follows = await releaseAlerts.pending()

    if (follows.length === 0) {
      logger.info('SendReleaseAlertsJob : aucune alerte de sortie à envoyer')
      return
    }

    let added = 0
    for (const follow of follows) {
      // Dédoublonnage de la file : tant qu'un job pour ce suivi est en attente
      // ou en cours (tentatives comprises), un 2e passage ne le remet pas en file.
      // .dedup() ne marche qu'avec dispatch (pas dispatchMany) : d'où la boucle.
      const { deduped } = await SendReleaseAlertJob.dispatch({ followId: follow.id })
        .dedup({ id: `follow-${follow.id}` })
        .run()

      if (deduped !== 'skipped') {
        added++
      }
    }

    logger.info(
      `SendReleaseAlertsJob : ${added} alerte(s) mise(s) en file "mails" ` +
        `(${follows.length - added} déjà en file)`
    )
  }

  async failed(error: Error) {
    logger.error({ err: error }, 'SendReleaseAlertsJob : échec définitif de la mise en file')
  }
}
