import Movie from '#models/movie'
import movieSync from '#services/movie_sync_service'
import { TmdbMovieNotFoundError } from '#services/tmdb_service'
import logger from '@adonisjs/core/services/logger'
import { Job, exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

interface SyncMovieJobPayload {
  /** Identifiant LOCAL du film (movies.id), pas l'identifiant TMDB */
  movieId: number
}

/**
 * Met à jour UN SEUL film depuis TMDB.
 *
 * Si TMDB échoue (réseau, 5xx, 429), le job lève l'erreur : la file le
 * retente plus tard, avec un délai qui double à chaque tentative
 * (~30s, 1min, 2min, 4min, 8min). Seul ce film est retenté.
 */
export default class SyncMovieJob extends Job<SyncMovieJobPayload> {
  static options: JobOptions = {
    name: 'SyncMovieJob',
    queue: 'tmdb',
    retry: {
      maxRetries: 5,
      backoff: exponentialBackoff({ baseDelay: '30s', maxDelay: '10m' }),
    },
  }

  async execute() {
    const movie = await Movie.find(this.payload.movieId)

    // Film supprimé de la base entre la mise en file et l'exécution :
    // il n'y a plus rien à faire, on termine sans erreur.
    if (!movie) {
      logger.info(
        { movieId: this.payload.movieId },
        'SyncMovieJob : film introuvable en base, ignoré'
      )
      return
    }

    try {
      const changes = await movieSync.sync(movie)
      logger.info(
        { movieId: movie.id, changes: changes.map((change) => change.column) },
        `SyncMovieJob : "${movie.title}" ${changes.length ? 'mis à jour' : 'déjà à jour'}`
      )
    } catch (error) {
      // 404 : le film n'existe plus chez TMDB. Réessayer ne changerait rien,
      // on ne relance donc pas l'erreur (pas de nouvelle tentative).
      if (error instanceof TmdbMovieNotFoundError) {
        logger.warn(
          { movieId: movie.id, tmdbId: movie.tmdbId },
          `SyncMovieJob : "${movie.title}" n'existe plus chez TMDB, synchronisation ignorée`
        )
        return
      }

      // Toute autre erreur est relancée : la file fera une nouvelle tentative
      // (ou appellera failed() si c'était la dernière).
      logger.warn(
        { movieId: movie.id, attempt: this.context.attempt, err: error },
        `SyncMovieJob : échec de la tentative ${this.context.attempt} pour "${movie.title}"`
      )
      throw error
    }
  }

  /**
   * Appelée quand toutes les tentatives ont échoué (échec définitif).
   */
  async failed(error: Error) {
    logger.error(
      { movieId: this.payload.movieId, err: error },
      'SyncMovieJob : échec définitif de la synchronisation'
    )
  }
}
