import { effectScope } from 'vue'
import type { H3Event } from 'h3'
import { defineNuxtPlugin, useRequestEvent, useRequestURL } from 'nuxt/app'
import {
  createFixtureOwnedService,
  useFixtureCounterService,
  useFixtureRollbackService,
  useRequestInfoService,
  useService,
} from '#up-nuxt/services/app/server'
import { originalFailure } from '../services/fixture-rollback.server'

export default defineNuxtPlugin({
  name: 'fixture-ssr-services',
  dependsOn: ['up-nuxt/services:app'],
  async setup(app) {
    const url = useRequestURL()
    let token = url.searchParams.get('token') || ''
    if (url.pathname === '/__nuxt_error') {
      const original = new URL(url.searchParams.get('url') ?? '', url)
      token = `error-page-${original.searchParams.get('token') ?? ''}`
    }
    if (!token) return
    if (useRequestInfoService() !== 'APP_SSR_ONLY_SENTINEL')
      throw new Error('SSR registry is missing its server-only service.')
    const event = useRequestEvent() as H3Event | undefined
    const counter = useFixtureCounterService()
    if (counter !== useService('fixture-counter'))
      throw new Error('App accessor identity mismatch.')
    counter.state.request = token
    if (token === 'browser-ssr') counter.hydrated.value = 17
    const initial = counter.increment()
    console.info(`APP_FIXTURE:ssr-ready:${token}:${initial}`)
    effectScope().run(() => createFixtureOwnedService(token, initial))
    if (token === 'rollback') {
      try {
        useFixtureRollbackService()
      } catch (error) {
        if (error !== originalFailure) throw error
        console.info('APP_FIXTURE:original-rollback-error')
      }
      if ((await app.runWithContext(() => useFixtureRollbackService())) !== 2)
        throw new Error('SSR factory retry did not recover.')
    }
    if (token === 'failed-plugin') throw new Error('Fixture plugin failure')
    if (token !== 'disconnect' || !event) return
    await new Promise<void>((resolve) => event.node.res.once('close', resolve))
    try {
      await app.runWithContext(() => useFixtureCounterService())
      console.info('APP_FIXTURE:late-access-open')
    } catch (error) {
      if (error instanceof Error && error.message.includes('disposed'))
        console.info('APP_FIXTURE:late-access-rejected')
    }
  },
})
