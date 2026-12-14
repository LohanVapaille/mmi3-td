import upcomingImport from '#services/upcoming_import_service'
import logger from '@adonisjs/core/services/logger'
import { Job, exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

/**
 * Importe les prochaines sorties en France depuis TMDB.
 *
 * L'import est idempotent (pas de doublon) : si une page TMDB échoue,
 * on peut retenter tout le job sans risque.
 */
export default class ImportUpcomingMoviesJob extends Job<Record<string, never>> {
  static options: JobOptions = {
    name: 'ImportUpcomingMoviesJob',
    queue: 'tmdb',
    retry: {
      maxRetries: 3,
      backoff: exponentialBackoff({ baseDelay: '1m', maxDelay: '15m' }),
    },
  }

  async execute() {
    try {
      const { added, updated } = await upcomingImport.import()
      logger.info(`ImportUpcomingMoviesJob : ${added} film(s) ajouté(s), ${updated} mis à jour`)
    } catch (error) {
      logger.warn(
        { attempt: this.context.attempt, err: error },
        `ImportUpcomingMoviesJob : échec de la tentative ${this.context.attempt}`
      )
      throw error
    }
  }

  async failed(error: Error) {
    logger.error({ err: error }, 'ImportUpcomingMoviesJob : échec définitif de l’import')
  }
}
