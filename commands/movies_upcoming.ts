import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class MoviesUpcoming extends BaseCommand {
  static commandName = 'movies:upcoming'
  static description = 'Importe les prochaines sorties en salle en France depuis TMDB'

  static options: CommandOptions = {
    startApp: true,
  }

  @flags.boolean({ description: 'Mettre l’import en file : le worker le traitera' })
  declare queue: boolean

  async run() {
    const { default: upcomingImport } = await import('#services/upcoming_import_service')
    const { default: ImportUpcomingMoviesJob } = await import('#jobs/import_upcoming_movies_job')

    /**
     * node ace movies:upcoming --queue
     */
    if (this.queue) {
      await ImportUpcomingMoviesJob.dispatch({})
      this.logger.success('Import des prochaines sorties mis en file "tmdb".')
      this.logger.info('Lancez le worker (npm run worker) pour le traiter.')
      return
    }

    /**
     * node ace movies:upcoming : import immédiat
     */
    try {
      const { added, updated } = await upcomingImport.import()
      this.logger.success(
        `Prochaines sorties importées : ${added} ajouté(s), ${updated} mis à jour.`
      )
    } catch (error) {
      this.logger.error(`Erreur TMDB : ${(error as Error).message}`)
      this.exitCode = 1
    }
  }
}
