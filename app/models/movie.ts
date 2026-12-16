import env from '#start/env'
import { MovieSchema } from '#database/schema'
import { scope } from '@adonisjs/lucid/orm'
import type { TmdbMovie } from '#services/tmdb_service'
import { DateTime } from 'luxon'

export default class Movie extends MovieSchema {
  /**
   * « Aujourd'hui » à Paris, à minuit. Le serveur tourne en UTC (TZ=UTC) :
   * entre minuit et 1h à Paris, la date UTC serait encore celle de la veille.
   */
  static today(): DateTime {
    return DateTime.now().setZone('Europe/Paris').startOf('day')
  }

  /**
   * Films pas encore sortis : date de sortie strictement après aujourd'hui.
   * Un film qui sort aujourd'hui est considéré comme sorti.
   */
  static upcoming = scope((query) => {
    query.where('release_date', '>', Movie.today().toISODate()!)
  })

  /**
   * Films déjà sortis (aujourd'hui compris). Les films sans date sont exclus.
   */
  static released = scope((query) => {
    query.where('release_date', '<=', Movie.today().toISODate()!)
  })

  /**
   * Conversion « film TMDB → attributs du modèle ».
   * C'est le SEUL endroit du projet qui fait cette conversion : le seeder,
   * la synchronisation et l'import des prochaines sorties l'utilisent.
   */
  static attributesFromTmdb(movie: TmdbMovie) {
    return {
      tmdbId: movie.id,
      title: movie.title,
      originalTitle: movie.original_title,
      overview: movie.overview || null,
      posterPath: movie.poster_path,
      backdropPath: movie.backdrop_path,
      releaseDate: movie.release_date ? DateTime.fromISO(movie.release_date) : null,
      voteAverage: movie.vote_average,
      voteCount: movie.vote_count,
      popularity: movie.popularity,
      originalLanguage: movie.original_language,
    }
  }

  get posterUrl(): string | null {
    return this.posterPath ? `${env.get('TMDB_IMAGE_BASE_URL')}/w500${this.posterPath}` : null
  }

  get backdropUrl(): string | null {
    return this.backdropPath ? `${env.get('TMDB_IMAGE_BASE_URL')}/w1280${this.backdropPath}` : null
  }

  get releaseYear(): number | null {
    return this.releaseDate ? this.releaseDate.year : null
  }
}
