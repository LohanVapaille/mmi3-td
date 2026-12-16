import SendFollowConfirmationJob from '#jobs/send_follow_confirmation_job'
import Movie from '#models/movie'
import MovieFollow from '#models/movie_follow'
import type { HttpContext } from '@adonisjs/core/http'

/**
 * Violation de la contrainte unique (user_id, movie_id) : le film est déjà suivi.
 */
function isUniqueViolation(error: unknown) {
  return (error as { code?: string })?.code === 'SQLITE_CONSTRAINT_UNIQUE'
}

export default class MovieFollowsController {
  /**
   * Suivre un film à venir (route protégée par le middleware auth).
   */
  async store({ params, auth, session, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const movie = await Movie.findOrFail(params.id)

    // Vérifié côté serveur : une requête envoyée sans passer par le bouton
    // ne doit pas pouvoir suivre un film déjà sorti.
    if (!movie.isUpcoming) {
      session.flash('error', `« ${movie.title} » est déjà sorti : impossible de le suivre.`)
      return response.redirect().back()
    }

    let follow: MovieFollow
    try {
      follow = await MovieFollow.create({ userId: user.id, movieId: movie.id })
    } catch (error) {
      // La contrainte unique de la base refuse le doublon (double clic, 2 onglets…)
      if (isUniqueViolation(error)) {
        session.flash('success', `Vous suivez déjà « ${movie.title} ».`)
        return response.redirect().back()
      }
      throw error
    }

    // L'email part en arrière-plan (file "mails") : la réponse n'attend pas
    // le serveur SMTP, et une panne SMTP ne fait pas échouer la requête.
    await SendFollowConfirmationJob.dispatch({ followId: follow.id })

    session.flash('success', `Vous serez averti à la sortie de « ${movie.title} ».`)
    return response.redirect().back()
  }

  /**
   * Ne plus suivre un film.
   */
  async destroy({ params, auth, session, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const movie = await Movie.findOrFail(params.id)

    await MovieFollow.query().where('user_id', user.id).where('movie_id', movie.id).delete()

    session.flash('success', `Vous ne suivez plus « ${movie.title} ».`)
    return response.redirect().back()
  }
}
