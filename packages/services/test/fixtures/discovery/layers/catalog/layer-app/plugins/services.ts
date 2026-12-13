import { defineNuxtPlugin } from 'nuxt/app'
import { useLibraryService, useService } from '#up-nuxt/services/app'

export default defineNuxtPlugin({
  name: 'fixture-layer-app',
  dependsOn: ['up-nuxt/services:app'],
  parallel: true,
  setup() {
    if (useLibraryService() !== useService('library'))
      throw new Error('Layer App service identity mismatch.')
    console.info('APP_FIXTURE:layer-plugin')
  },
})
