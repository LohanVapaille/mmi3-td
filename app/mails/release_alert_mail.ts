import Movie from '#models/movie'
import type User from '#models/user'
import { BaseMail } from '@adonisjs/mail'

/**
 * Échappe le texte inséré dans le HTML (un titre de film peut contenir < ou &).
 */
function escapeHtml(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * Alerte envoyée le jour de la sortie d'un film suivi.
 */
export default class ReleaseAlertMail extends BaseMail {
  constructor(
    private user: User,
    private movie: Movie
  ) {
    super()
  }

  prepare() {
    const title = this.movie.title

    // Normalement le film sort aujourd'hui. S'il est sorti plus tôt (alerte
    // en retard après un passage manqué), on donne sa vraie date.
    const releasedToday = this.movie.releaseDate?.toISODate() === Movie.today().toISODate()
    const when = releasedToday ? 'sort aujourd’hui' : `est sorti le ${this.movie.releaseDateLabel}`

    this.message
      .to(this.user.email)
      .subject(`« ${title} » ${when} au cinéma !`)
      .text(
        `Bonjour,\n\nLe film que vous suivez, « ${title} », ${when} au cinéma.\n\n` +
          `Bonne séance !\nLe Ciné-club`
      )
      .html(
        `<p>Bonjour,</p>` +
          `<p>Le film que vous suivez, <strong>${escapeHtml(title)}</strong>, ${when} au cinéma.</p>` +
          `<p>Bonne séance !<br>Le Ciné-club</p>`
      )
  }
}
