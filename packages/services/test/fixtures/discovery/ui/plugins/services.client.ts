import { defineNuxtPlugin } from 'nuxt/app'
import { useFixtureCounterService, useService } from '#up-nuxt/services/app/client'

export default defineNuxtPlugin({
  dependsOn: ['up-nuxt/services:app'],
  setup() {
    if (useFixtureCounterService() !== useService('fixture-counter'))
      throw new Error('Explicit browser service unavailable')
    console.info('APP_FIXTURE:client-entry')
  },
})
