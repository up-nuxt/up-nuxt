import { defineNuxtPlugin } from 'nuxt/app'
import { useTitleService } from '#up-nuxt/services/app/server'

export default defineNuxtPlugin({
  dependsOn: ['up-nuxt/services:app'],
  setup() {
    if (useTitleService() !== 'EXPLICIT_APP_SERVICE')
      throw new Error('Explicit SSR service unavailable')
  },
})
