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
   * LA règle « le film n'est pas encore sorti » : sa date de sortie est
   * strictement après aujourd'hui (à Paris). Un film qui sort aujourd'hui
   * est considéré comme sorti. Un film sans date n'est pas « à venir ».
   *
   * Elle est écrite ici une seule fois, en deux versions qui doivent rester
   * identiques : `isUpcoming` pour un film déjà chargé (contrôleur, affichage,
   * email) et le scope `upcoming` pour filtrer en SQL (rail de l'accueil).
   */
  get isUpcoming(): boolean {
    // Comparaison des dates AAAA-MM-JJ : comparer des DateTime comparerait
    // aussi les fuseaux (minuit UTC ≠ minuit à Paris).
    return this.releaseDate !== null && this.releaseDate.toISODate()! > Movie.today().toISODate()!
  }

  static upcoming = scope((query) => {
    query.where('release_date', '>', Movie.today().toISODate()!)
  })

  /**
   * L'inverse : films déjà sortis (aujourd'hui compris). Les films sans date sont exclus.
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

  /**
   * Date de sortie en toutes lettres, en français : « 9 décembre 2026 »,
   * « 1er janvier 2027 ». Sert aux vignettes et aux emails.
   */
  get releaseDateLabel(): string | null {
    const date = this.releaseDate
    if (!date) {
      return null
    }
    return `${date.day === 1 ? '1er' : date.day} ${date.setLocale('fr').toFormat('LLLL yyyy')}`
  }
}
