import { defineService } from '@up-nuxt/services/runtime'

export default defineService(() => ({
  async generate() {
    return 'FINGERPRINT_SERVICE_SENTINEL' as const
  },
}))
