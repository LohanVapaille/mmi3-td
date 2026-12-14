import Movie from '#models/movie'
import tmdb from '#services/tmdb_service'
import { DateTime } from 'luxon'

/**
 * Une colonne modifiée par la synchronisation.
 */
export interface MovieChange {
  column: string
  before: unknown
  after: unknown
}

/**
 * Rend une valeur lisible (les dates Luxon deviennent AAAA-MM-JJ).
 */
function readable(value: unknown) {
  return DateTime.isDateTime(value) ? value.toISODate() : value
}

export class MovieSyncService {
  /**
   * Met à jour un film de la base à partir de son détail TMDB.
   *
   * - n'écrit en base QUE si une colonne a changé ;
   * - renvoie la liste des colonnes modifiées (ancienne et nouvelle valeur),
   *   vide si le film était déjà à jour.
   *
   * Laisse remonter TmdbMovieNotFoundError (404) et les erreurs réseau / 5xx :
   * c'est à l'appelant (job ou commande) de décider quoi en faire.
   */
  async sync(movie: Movie): Promise<MovieChange[]> {
    const details = await tmdb.movie(movie.tmdbId)

    // merge() remplit le modèle sans l'enregistrer : Lucid compare ensuite
    // chaque attribut avec la valeur lue en base ($original).
    movie.merge(Movie.attributesFromTmdb(details))

    if (!movie.$isDirty) {
      return []
    }

    const changes = Object.keys(movie.$dirty).map((column) => ({
      column,
      before: readable(movie.$original[column]),
      after: readable(movie.$attributes[column]),
    }))

    await movie.save()

    return changes
  }
}

export default new MovieSyncService()
