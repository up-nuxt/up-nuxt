import { useCounterService } from '#up-nuxt/services/nitro'

export default defineEventHandler(() => ({ count: useCounterService().read() }))
