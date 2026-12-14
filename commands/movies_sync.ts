import { BaseCommand, args, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/** Longueur max d'une valeur dans le tableau (les synopsis sont tronqués) */
const MAX_LENGTH = 60

function truncate(value: unknown): string {
  const text = value === null || value === undefined ? '—' : String(value)
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text
}

export default class MoviesSync extends BaseCommand {
  static commandName = 'movies:sync'
  static description = 'Met à jour un film (ou tout le catalogue) depuis TMDB'

  static options: CommandOptions = {
    startApp: true,
  }

  @args.string({ description: 'Identifiant local du film (movies.id)', required: false })
  declare id?: string

  @flags.boolean({ description: 'Mettre le job en file : le worker le traitera' })
  declare queue: boolean

  @flags.boolean({ description: 'Lancer la mise à jour complète du catalogue' })
  declare all: boolean

  async run() {
    // Les imports sont faits ici (et pas en haut du fichier) : l'application
    // doit être démarrée avant de charger les modèles et les jobs.
    const { default: Movie } = await import('#models/movie')
    const { default: movieSync } = await import('#services/movie_sync_service')
    const { TmdbMovieNotFoundError } = await import('#services/tmdb_service')
    const { default: SyncMovieJob } = await import('#jobs/sync_movie_job')
    const { default: SyncAllMoviesJob } = await import('#jobs/sync_all_movies_job')

    if (this.all && this.id) {
      return this.fail('Utilisez soit un identifiant, soit --all, pas les deux.')
    }

    /**
     * node ace movies:sync --all
     */
    if (this.all) {
      await SyncAllMoviesJob.dispatch({})
      this.logger.success('Mise à jour complète mise en file "tmdb".')
      this.logger.info('Lancez le worker (npm run worker) pour la traiter.')
      return
    }

    if (!this.id) {
      return this.fail('Indiquez un identifiant de film ou --all. Ex : node ace movies:sync 42')
    }

    const movieId = Number(this.id)
    if (!Number.isInteger(movieId) || movieId <= 0) {
      return this.fail(`Identifiant invalide : "${this.id}"`)
    }

    const movie = await Movie.find(movieId)
    if (!movie) {
      return this.fail(`Aucun film avec l'identifiant ${movieId} en base.`)
    }

    /**
     * node ace movies:sync 42 --queue
     */
    if (this.queue) {
      await SyncMovieJob.dispatch({ movieId })
      this.logger.success(`Mise à jour de "${movie.title}" mise en file "tmdb".`)
      this.logger.info('Lancez le worker (npm run worker) pour la traiter.')
      return
    }

    /**
     * node ace movies:sync 42 : mise à jour immédiate, sans passer par la file
     */
    let changes
    try {
      changes = await movieSync.sync(movie)
    } catch (error) {
      if (error instanceof TmdbMovieNotFoundError) {
        return this.fail(`"${movie.title}" (TMDB ${movie.tmdbId}) n'existe plus chez TMDB.`)
      }
      // Réseau, 5xx, 429, clé invalide… : message lisible plutôt qu'une pile d'appels
      return this.fail(`Erreur TMDB : ${(error as Error).message}`)
    }

    if (changes.length === 0) {
      this.logger.info(`"${movie.title}" est déjà à jour, rien n'a changé.`)
      return
    }

    this.logger.success(`"${movie.title}" mis à jour (${changes.length} colonne(s)) :`)
    const table = this.ui.table().head(['Colonne', 'Avant', 'Après'])
    for (const change of changes) {
      table.row([change.column, truncate(change.before), truncate(change.after)])
    }
    table.render()
  }

  /**
   * Affiche une erreur et termine la commande avec un code de sortie non nul.
   */
  private fail(message: string) {
    this.logger.error(message)
    this.exitCode = 1
  }
}
