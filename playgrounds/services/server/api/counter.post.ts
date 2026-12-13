import { useService } from '#up-nuxt/services/nitro'

export default defineEventHandler(() => ({ count: useService('counter').increment() }))
