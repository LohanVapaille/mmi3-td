import FollowConfirmationMail from '#mails/follow_confirmation_mail'
import MovieFollow from '#models/movie_follow'
import logger from '@adonisjs/core/services/logger'
import mail from '@adonisjs/mail/services/main'
import { Job, exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

interface SendFollowConfirmationJobPayload {
  /** Identifiant du suivi (movie_follows.id) */
  followId: number
}

/**
 * Envoie l'email de confirmation quand un utilisateur suit un film.
 *
 * Le contrôleur met ce job en file et répond tout de suite : la requête HTTP
 * n'attend jamais le serveur SMTP. S'il est en panne, c'est ce job qui
 * échoue et qui est retenté, pas la requête.
 */
export default class SendFollowConfirmationJob extends Job<SendFollowConfirmationJobPayload> {
  static options: JobOptions = {
    name: 'SendFollowConfirmationJob',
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

    // L'utilisateur ne suit plus le film (ou a été supprimé) : rien à envoyer
    if (!follow) {
      logger.info(
        { followId: this.payload.followId },
        'SendFollowConfirmationJob : suivi introuvable, email ignoré'
      )
      return
    }

    try {
      await mail.send(new FollowConfirmationMail(follow.user, follow.movie))
      logger.info(
        { followId: follow.id },
        `SendFollowConfirmationJob : confirmation envoyée pour "${follow.movie.title}"`
      )
    } catch (error) {
      // SMTP injoignable, refus du serveur… : on relance l'erreur pour que la file retente
      logger.warn(
        { followId: follow.id, attempt: this.context.attempt, err: error },
        `SendFollowConfirmationJob : échec de la tentative ${this.context.attempt}`
      )
      throw error
    }
  }

  async failed(error: Error) {
    logger.error(
      { followId: this.payload.followId, err: error },
      'SendFollowConfirmationJob : échec définitif de l’envoi de la confirmation'
    )
  }
}
