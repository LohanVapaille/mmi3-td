import env from '#start/env'
import ky, { HTTPError, type KyInstance } from 'ky'

/**
 * Levée quand TMDB répond 404 : le film n'existe plus chez TMDB.
 * Ce n'est pas une panne passagère, inutile de réessayer.
 */
export class TmdbMovieNotFoundError extends Error {
  constructor(public tmdbId: number) {
    super(`Le film TMDB ${tmdbId} n'existe pas (404)`)
  }
}

/**
 * Champs communs aux listes (popular, upcoming) et au détail d'un film.
 * https://developer.themoviedb.org/reference/movie-popular-list
 * https://developer.themoviedb.org/reference/movie-details
 */
export interface TmdbMovie {
  id: number
  title: string
  original_title: string
  overview: string
  poster_path: string | null
  backdrop_path: string | null
  release_date: string
  vote_average: number
  vote_count: number
  popularity: number
  original_language: string
}

export class TmdbService {
  #client: KyInstance

  constructor() {
    this.#client = ky.create({
      prefix: env.get('TMDB_BASE_URL'),
      headers: {
        Authorization: `Bearer ${env.get('TMDB_READ_ACCESS_TOKEN').release()}`,
        Accept: 'application/json',
      },
    })
  }

  /**
   * Récupère une page de films populaires (20 films par page).
   */
  async popular(page: number = 1): Promise<TmdbMovie[]> {
    const response = await this.#client
      .get('movie/popular', { searchParams: { page, language: 'fr-FR' } })
      .json<{ results: TmdbMovie[] }>()

    return response.results
  }

  /**
   * Récupère une page des prochaines sorties en salle dans une région.
   * https://developer.themoviedb.org/reference/movie-upcoming-list
   *
   * Renvoie aussi `totalPages` pour savoir quand s'arrêter.
   */
  async upcoming(
    page: number = 1,
    region: string = 'FR'
  ): Promise<{ results: TmdbMovie[]; totalPages: number }> {
    const response = await this.#client
      .get('movie/upcoming', { searchParams: { page, region, language: 'fr-FR' }, retry: 0 })
      .json<{ results: TmdbMovie[]; total_pages: number }>()

    return { results: response.results, totalPages: response.total_pages }
  }

  /**
   * Récupère le détail d'un film (endpoint Movie details).
   *
   * `retry: 0` : on désactive les nouvelles tentatives de ky, c'est la file
   * (@adonisjs/queue) qui s'en charge, avec un délai croissant.
   */
  async movie(tmdbId: number): Promise<TmdbMovie> {
    try {
      return await this.#client
        .get(`movie/${tmdbId}`, { searchParams: { language: 'fr-FR' }, retry: 0 })
        .json<TmdbMovie>()
    } catch (error) {
      if (error instanceof HTTPError && error.response.status === 404) {
        throw new TmdbMovieNotFoundError(tmdbId)
      }
      throw error
    }
  }
}

export default new TmdbService()
