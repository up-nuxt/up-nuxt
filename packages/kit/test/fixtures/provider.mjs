import { join } from 'node:path'
import { defineUpNuxtModule } from '@up-nuxt/kit'

export default defineUpNuxtModule({
  name: 'provider',
  async setup(_options, nuxt, up) {
    await Promise.resolve()
    up.capabilities.provide('features:sources', [
      {
        featureId: 'demo',
        scope: 'app',
        directory: join(nuxt.options.rootDir, 'extra'),
      },
    ])
  },
})
