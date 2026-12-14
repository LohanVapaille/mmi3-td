import env from '#start/env'
import { defineConfig, drivers } from '@adonisjs/queue'

export default defineConfig({
  default: env.get('QUEUE_DRIVER', 'database'),

  adapters: {
    database: drivers.database(),
    sync: drivers.sync(),
  },

  /**
   * Files dédiées : `tmdb` pour les appels à l'API TMDB, `mails` pour les emails.
   * Les déclarer ici permet à `node ace queue:work --all-queues` de les écouter.
   */
  queues: {
    tmdb: {},
    mails: {},
  },

  worker: {
    concurrency: 5,
    idleDelay: '2s',
  },

  locations: ['./app/jobs/**/*.{ts,js}'],
})
