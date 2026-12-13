import { defineService } from '@up-nuxt/services/runtime'

if (import.meta.server) throw new Error('Client service was evaluated by Nuxt SSR.')

export default defineService((path: string, volume = 1, ...tags: string[]) => ({
  path,
  volume,
  tags,
  label: 'APP_BROWSER_ONLY_SENTINEL',
}))
