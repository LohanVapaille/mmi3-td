import type Movie from '#models/movie'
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
 * Email envoyé quand un utilisateur commence à suivre un film à venir.
 */
export default class FollowConfirmationMail extends BaseMail {
  constructor(
    private user: User,
    private movie: Movie
  ) {
    super()
  }

  prepare() {
    const title = this.movie.title
    const date = this.movie.releaseDateLabel

    this.message
      .to(this.user.email)
      .subject(`Vous suivez « ${title} »`)
      .text(
        `Bonjour,\n\nVous suivez « ${title} », qui sort le ${date}.\n` +
          `Nous vous enverrons un email le jour de sa sortie.\n\nLe Ciné-club`
      )
      .html(
        `<p>Bonjour,</p>` +
          `<p>Vous suivez <strong>${escapeHtml(title)}</strong>, qui sort le ${date}.</p>` +
          `<p>Nous vous enverrons un email le jour de sa sortie.</p>` +
          `<p>Le Ciné-club</p>`
      )
  }
}
