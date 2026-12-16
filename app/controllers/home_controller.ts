import Movie from '#models/movie'
import MovieTransformer from '#transformers/movie_transformer'
import type { HttpContext } from '@adonisjs/core/http'

/**
 * Minimum amount of TMDB votes required for a movie to show up in the
 * "top rated" rail, so a single enthusiastic voter cannot push a movie
 * to the top of the list.
 */
const MIN_VOTES_FOR_TOP_RATED = 500

/** Nombre de films dans le rail « Prochainement au cinéma » */
const UPCOMING_COUNT = 6

export default class HomeController {
  async index({ inertia }: HttpContext) {
    const [featured, popular, newest, topRated, upcoming] = await Promise.all([
      // La bannière « À l'affiche » ne met jamais en avant un film pas encore sorti
      Movie.query()
        .withScopes((scopes) => scopes.released())
        .whereNotNull('backdropPath')
        .orderBy('popularity', 'desc')
        .first(),

      Movie.query().orderBy('popularity', 'desc').offset(1).limit(6),

      Movie.query()
        .withScopes((scopes) => scopes.released())
        .orderBy('releaseDate', 'desc')
        .limit(6),

      Movie.query()
        .where('voteCount', '>=', MIN_VOTES_FOR_TOP_RATED)
        .orderBy('voteAverage', 'desc')
        .limit(6),

      // Prochaines sorties, de la plus proche à la plus lointaine
      Movie.query()
        .withScopes((scopes) => scopes.upcoming())
        .orderBy('releaseDate', 'asc')
        .limit(UPCOMING_COUNT),
    ])

    return inertia.render('home', {
      featured: MovieTransformer.transform(featured),
      popular: MovieTransformer.transform(popular).useVariant('toSummary'),
      newest: MovieTransformer.transform(newest).useVariant('toSummary'),
      topRated: MovieTransformer.transform(topRated).useVariant('toSummary'),
      upcoming: MovieTransformer.transform(upcoming).useVariant('toUpcoming'),
    })
  }
}
