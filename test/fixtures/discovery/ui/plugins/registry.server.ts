import { registry } from '#build/services/ssr'

export default defineNuxtPlugin(() => ({ provide: { fixtureRegistry: registry } }))
