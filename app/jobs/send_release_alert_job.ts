import ReleaseAlertMail from '#mails/release_alert_mail'
import MovieFollow from '#models/movie_follow'
import logger from '@adonisjs/core/services/logger'
import mail from '@adonisjs/mail/services/main'
import { Job, exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'
import { DateTime } from 'luxon'

interface SendReleaseAlertJobPayload {
  /** Identifiant du suivi (movie_follows.id) */
  followId: number
}

/**
 * Envoie UNE alerte de sortie (un suivi = un email), puis la marque comme envoyée.
 *
 * Si l'envoi échoue, seul cet email est retenté. notified_at n'est rempli
 * qu'APRÈS un envoi réussi : un email en échec définitif n'est jamais marqué
 * comme envoyé, et il repartira au passage planifié suivant.
 */
export default class SendReleaseAlertJob extends Job<SendReleaseAlertJobPayload> {
  static options: JobOptions = {
    name: 'SendReleaseAlertJob',
    queue: 'mails',
    retry: {
      maxRetries: 5,
      backoff: exponentialBackoff({ baseDelay: '30s', maxDelay: '10m' }),
    },
  }

  async execute() {
    const follow = await MovieFollow.query()
      .where('id', this.payload.followId)
      .preload('user')
      .preload('movie')
      .first()

    // L'utilisateur ne suit plus le film (ou il a été supprimé) : rien à envoyer
    if (!follow) {
      logger.info(
        { followId: this.payload.followId },
        'SendReleaseAlertJob : suivi introuvable, alerte ignorée'
      )
      return
    }

    // Déjà envoyée (par un autre passage) : on ne l'envoie jamais deux fois
    if (follow.notifiedAt) {
      logger.info({ followId: follow.id }, 'SendReleaseAlertJob : alerte déjà envoyée, ignorée')
      return
    }

    // La date de sortie a été repoussée entre-temps (synchro TMDB) : pas encore
    if (follow.movie.isUpcoming) {
      logger.info(
        { followId: follow.id },
        `SendReleaseAlertJob : "${follow.movie.title}" n'est plus sorti aujourd'hui, alerte reportée`
      )
      return
    }

    try {
      await mail.send(new ReleaseAlertMail(follow.user, follow.movie))
    } catch (error) {
      // SMTP injoignable… : on relance l'erreur pour que la file retente CET email
      logger.warn(
        { followId: follow.id, attempt: this.context.attempt, err: error },
        `SendReleaseAlertJob : échec de la tentative ${this.context.attempt}`
      )
      throw error
    }

    // Marqué comme envoyé seulement maintenant, une fois l'email parti
    follow.notifiedAt = DateTime.now()
    await follow.save()

    logger.info(
      { followId: follow.id },
      `SendReleaseAlertJob : alerte envoyée pour "${follow.movie.title}"`
    )
  }

  /**
   * Échec définitif : notified_at reste vide, l'alerte repartira au prochain passage.
   */
  async failed(error: Error) {
    logger.error(
      { followId: this.payload.followId, err: error },
      'SendReleaseAlertJob : échec définitif, alerte non envoyée (retentée au prochain passage)'
    )
  }
}
