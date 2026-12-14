import Movie from '#models/movie'
import tmdb, { type TmdbMovie } from '#services/tmdb_service'
import upcomingImport from '#services/upcoming_import_service'
import { BaseSeeder } from '@adonisjs/lucid/seeders'

const PAGES_TO_FETCH = 5

export default class extends BaseSeeder {
  async run() {
    /**
     * Le classement TMDB évolue entre deux appels : un même film peut donc
     * apparaître sur deux pages. On l'indexe par son identifiant TMDB, qui
     * est aussi la clé unique en base.
     */
    const movies = new Map<number, TmdbMovie>()

    for (let page = 1; page <= PAGES_TO_FETCH; page++) {
      for (const movie of await tmdb.popular(page)) {
        movies.set(movie.id, movie)
      }
    }

    const payload = [...movies.values()].map((movie) => Movie.attributesFromTmdb(movie))

    await Movie.updateOrCreateMany('tmdbId', payload)

    /**
     * Prochaines sorties en France : même code que le job planifié et la
     * commande movies:upcoming.
     */
    const { added, updated } = await upcomingImport.import()
    console.log(`Prochaines sorties : ${added} ajouté(s), ${updated} mis à jour`)
  }
}
