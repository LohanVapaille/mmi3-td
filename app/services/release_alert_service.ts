import MovieFollow from '#models/movie_follow'

export class ReleaseAlertService {
  /**
   * Les alertes de sortie à envoyer : suivis pas encore notifiés
   * (notified_at vide) dont le film est sorti, aujourd'hui OU AVANT.
   *
   * « Ou avant » : si un passage a été manqué (worker arrêté), les alertes
   * en retard partent au passage suivant. La règle « sorti » est celle du
   * modèle Movie (scope released), pas réécrite ici.
   *
   * Utilisé par le job planifié et par la commande notify:movie-releases.
   */
  async pending(): Promise<MovieFollow[]> {
    return MovieFollow.query()
      .whereNull('notified_at')
      .whereHas('movie', (movies) => movies.withScopes((scopes) => scopes.released()))
      .preload('user')
      .preload('movie')
      .orderBy('id')
  }
}

export default new ReleaseAlertService()
