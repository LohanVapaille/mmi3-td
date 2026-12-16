import type Movie from '#models/movie'
import { BaseTransformer } from '@adonisjs/core/transformers'

export default class MovieTransformer extends BaseTransformer<Movie> {
  /**
   * Lightweight payload used by the listing page
   */
  toSummary() {
    return {
      id: this.resource.id,
      title: this.resource.title,
      posterUrl: this.resource.posterUrl,
      releaseYear: this.resource.releaseYear,
      voteAverage: this.resource.voteAverage,
    }
  }

  /**
   * Vignette d'un film à venir : la date de sortie en toutes lettres
   * remplace l'année et la note (« Sortie le 9 décembre 2026 »).
   */
  toUpcoming() {
    const { id, title, posterUrl } = this.toSummary()
    const date = this.resource.releaseDate

    return {
      id,
      title,
      posterUrl,
      releaseLabel: date
        ? `Sortie le ${date.day === 1 ? '1er' : date.day} ${date.setLocale('fr').toFormat('LLLL yyyy')}`
        : null,
    }
  }

  toObject() {
    return {
      ...this.toSummary(),
      tmdbId: this.resource.tmdbId,
      originalTitle: this.resource.originalTitle,
      overview: this.resource.overview,
      backdropUrl: this.resource.backdropUrl,
      releaseDate: this.resource.releaseDate?.toISODate() ?? null,
      voteCount: this.resource.voteCount,
      originalLanguage: this.resource.originalLanguage,
    }
  }
}
