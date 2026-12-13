import { defineService } from '@up-nuxt/services/runtime'

export default defineService((input = 1) => ({ runtime: 'nitro' as const, input }))
