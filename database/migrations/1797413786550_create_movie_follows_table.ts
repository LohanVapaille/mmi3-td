import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Un utilisateur suit un film à venir pour être averti à sa sortie.
 */
export default class extends BaseSchema {
  protected tableName = 'movie_follows'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id').notNullable()

      // Si l'utilisateur ou le film est supprimé, ses suivis disparaissent avec lui
      table
        .integer('user_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('users')
        .onDelete('CASCADE')
      table
        .integer('movie_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('movies')
        .onDelete('CASCADE')

      // Date d'envoi de l'alerte de sortie : null tant qu'elle n'est pas partie
      table.timestamp('notified_at').nullable()

      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').nullable()

      // C'est la base qui garantit qu'on ne suit pas deux fois le même film
      table.unique(['user_id', 'movie_id'])
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
