import { defineLazyService } from '@up-nuxt/services/runtime'

export default defineLazyService(() => import('../lib/fingerprint.ts'))
