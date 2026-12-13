import { registry } from '#build/services/browser'

export default defineNuxtPlugin(() => ({ provide: { fixtureRegistry: registry } }))
