import { defineService } from '@up-nuxt/services/runtime'

export default defineService((input = 'app') => ({ runtime: 'app' as const, input }))
