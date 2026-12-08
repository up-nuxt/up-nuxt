import { defineService } from '@up-nuxt/services/runtime'

export default defineService((path: string, volume = 1, ...tags: string[]) => ({
  path, volume, tags, label: 'APP_BROWSER_ONLY_SENTINEL',
}))
