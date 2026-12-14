import Movie from '#models/movie'
import tmdb, { type TmdbMovie } from '#services/tmdb_service'

/** Limite raisonnable : 5 pages = 100 films au maximum */
const MAX_PAGES = 5

export interface UpcomingImportResult {
  added: number
  updated: number
}

export class UpcomingImportService {
  /**
   * Importe les prochaines sorties en salle en France.
   *
   * - lit plusieurs pages, sans dépasser MAX_PAGES (ni le nombre de pages TMDB) ;
   * - ne garde que les films qui sortent aujourd'hui ou plus tard ;
   * - un film déjà connu (même tmdb_id) est mis à jour, jamais dupliqué.
   *
   * Utilisé par le job planifié, la commande movies:upcoming et le seeder.
   */
  async import(): Promise<UpcomingImportResult> {
    // Un même film peut apparaître sur deux pages si le classement bouge
    // entre deux appels : on l'indexe par son identifiant TMDB.
    const movies = new Map<number, TmdbMovie>()
    const today = Movie.today().toISODate()!

    let totalPages = 1
    for (let page = 1; page <= Math.min(MAX_PAGES, totalPages); page++) {
      const response = await tmdb.upcoming(page)
      totalPages = response.totalPages

      for (const movie of response.results) {
        // release_date est une chaîne AAAA-MM-JJ : la comparaison de chaînes
        // suit l'ordre des dates.
        if (movie.release_date && movie.release_date >= today) {
          movies.set(movie.id, movie)
        }
      }
    }

    if (movies.size === 0) {
      return { added: 0, updated: 0 }
    }

    // Films déjà en base, AVANT l'import : ils seront mis à jour, pas ajoutés.
    const existing = await Movie.query()
      .whereIn('tmdb_id', [...movies.keys()])
      .count('* as total')
    const updated = Number(existing[0].$extras.total)

    // updateOrCreateMany s'appuie sur tmdb_id (colonne unique) : c'est ce qui
    // garantit l'absence de doublon si l'import est lancé deux fois.
    await Movie.updateOrCreateMany(
      'tmdbId',
      [...movies.values()].map((movie) => Movie.attributesFromTmdb(movie))
    )

    return { added: movies.size - updated, updated }
  }
}

export default new UpcomingImportService()
