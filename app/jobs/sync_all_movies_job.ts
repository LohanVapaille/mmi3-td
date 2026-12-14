import Movie from '#models/movie'
import SyncMovieJob from '#jobs/sync_movie_job'
import logger from '@adonisjs/core/services/logger'
import { Job } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

/**
 * Mise à jour complète du catalogue.
 *
 * Ce job n'appelle pas TMDB lui-même : il met en file un SyncMovieJob
 * par film. Chaque film a ainsi ses propres tentatives en cas d'échec.
 */
export default class SyncAllMoviesJob extends Job<Record<string, never>> {
  static options: JobOptions = {
    name: 'SyncAllMoviesJob',
    queue: 'tmdb',
    maxRetries: 2,
  }

  async execute() {
    const movies = await Movie.query().select('id')

    if (movies.length === 0) {
      logger.info('SyncAllMoviesJob : catalogue vide, rien à synchroniser')
      return
    }

    // dispatchMany insère tous les jobs en une seule requête.
    await SyncMovieJob.dispatchMany(movies.map((movie) => ({ movieId: movie.id }))).run()

    logger.info(`SyncAllMoviesJob : ${movies.length} films mis en file "tmdb"`)
  }

  async failed(error: Error) {
    logger.error({ err: error }, 'SyncAllMoviesJob : échec définitif de la mise en file')
  }
}
