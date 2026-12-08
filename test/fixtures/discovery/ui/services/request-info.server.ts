import { defineService } from '@up-nuxt/services/runtime'

export default defineService(() => 'APP_SSR_ONLY_SENTINEL' as const)
