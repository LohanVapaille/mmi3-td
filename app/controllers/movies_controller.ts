import Movie from '#models/movie'
import MovieFollow from '#models/movie_follow'
import MovieTransformer from '#transformers/movie_transformer'
import type { HttpContext } from '@adonisjs/core/http'

export default class MoviesController {
  async index({ request, inertia }: HttpContext) {
    const page = request.input('page', 1)
    const search = request.input('search', '')

    const query = Movie.query().orderBy('popularity', 'desc')

    if (search) {
      query.whereLike('title', `%${search}%`)
    }

    const movies = await query.paginate(page, 25)

    return inertia.render('movies/index', {
      movies: MovieTransformer.paginate(movies.all(), movies.getMeta()).useVariant('toSummary'),
      search,
    })
  }

  async show({ params, inertia, auth }: HttpContext) {
    const movie = await Movie.findOrFail(params.id)

    // L'utilisateur connecté suit-il déjà ce film ? (false pour un visiteur)
    const isFollowing = auth.user
      ? (await MovieFollow.query()
          .where('user_id', auth.user.id)
          .where('movie_id', movie.id)
          .first()) !== null
      : false

    return inertia.render('movies/show', {
      movie: MovieTransformer.transform(movie),
      isFollowing,
    })
  }
}
