import { computed, createSSRApp, effectScope, nextTick, onScopeDispose, reactive, ref, watch, watchEffect } from 'vue'
import { expect, it, vi } from 'vitest'
import { createAppService, installAppServices, useAppService } from '../../src/runtime/app/adapter.js'
import { defineService, onServiceDispose } from '../../src/runtime/index.js'

function appHost() {
  const app = {
    vueApp: createSSRApp({}),
    _scope: effectScope(true),
    runWithContext<T>(run: () => T) { return app.vueApp.runWithContext(run) },
  }
  const register = vi.fn<(close: () => Promise<void>) => void>()
  return { app, register, close: () => register.mock.calls[0]?.[0]() }
}

it('keeps App effects independent of the first consumer and preserves reactive identity', async () => {
  const first = appHost()
  const second = appHost()
  const external = ref(0)
  const shared = defineService(() => {
    const state = reactive({ count: 0 })
    const count = ref(0)
    const doubled = computed(() => count.value * 2)
    watch(external, value => { count.value = value })
    effectScope().run(() => watchEffect(() => { state.count = doubled.value }))
    return { state, count, doubled }
  })
  const factory = vi.fn()
  const combined = defineService(() => {
    factory()
    return useAppService(() => first.app, 'shared')
  })
  const registry = { shared, alias: shared, combined }
  const get = () => first.app
  expect(() => useAppService(() => null, 'shared')).toThrow('active Nuxt App context')
  expect(() => useAppService(get, 'shared')).toThrow('plugin has run')
  installAppServices(first.app, registry, first.register)
  installAppServices(first.app, registry, first.register)
  installAppServices(second.app, registry, second.register)
  expect(first.register).toHaveBeenCalledOnce()
  expect(factory).not.toHaveBeenCalled()
  const consumer = effectScope()
  const value = consumer.run(() => useAppService(get, 'combined')) as { count: { value: number }, state: { count: number } }
  expect(value).toBe(useAppService(get, 'alias'))
  expect(value).not.toBe(useAppService(() => second.app, 'shared'))
  consumer.stop()
  external.value = 2
  await nextTick()
  expect(value.count.value).toBe(2)
  expect(value.state.count).toBe(4)
  await first.close()
  external.value = 3
  await nextTick()
  expect(value.count.value).toBe(2)
  expect(() => useAppService(get, 'shared')).toThrow('disposed')
  await second.close()
})


it('stops owned and failed scopes immediately and awaits selective cleanup before shared resources', async () => {
  const host = appHost()
  const get = () => host.app
  const source = ref(0)
  const events: string[] = []
  const pending = Promise.withResolvers<undefined>()
  const token = {}
  const original = new Error('original')
  const shared = defineService(() => {
    onServiceDispose(() => { events.push('shared') })
    return token
  })
  const child = defineService((name: string) => {
    watch(source, () => { events.push(`watch:${name}`) }, { flush: 'sync' })
    onScopeDispose(() => { events.push(`scope:${name}`) })
    onServiceDispose(async () => {
      if (name === 'one') await pending.promise
      events.push(`cleanup:${name}`)
    })
    return useAppService(get, 'shared')
  })
  const parent = defineService(() => createAppService(get, 'child', ['nested']))
  const failing = defineService(() => {
    createAppService(get, 'child', ['failed'])
    throw original
  })
  installAppServices(host.app, { shared, child, parent, failing }, host.register)
  expect(() => createAppService(get, 'child', ['unowned'])).toThrow('active Vue Effect Scope')
  expect(() => host.app._scope.run(() => createAppService(get, 'child', ['unowned']))).toThrow('active Vue Effect Scope')
  expect(() => useAppService(get, 'failing')).toThrow(original)
  const first = effectScope()
  const second = effectScope()
  first.run(() => {
    expect(createAppService(get, 'child', ['one'])).toBe(token)
    expect(useAppService(get, 'parent')).toBe(token)
  })
  second.run(() => expect(createAppService(get, 'child', ['two'])).toBe(token))
  first.stop()
  expect(events).toContain('scope:one')
  expect(events).toContain('scope:failed')
  source.value++
  expect(events).not.toContain('watch:one')
  expect(events).not.toContain('watch:failed')
  expect(events).toContain('watch:two')
  expect(events).toContain('watch:nested')
  const closing = host.close()
  expect(closing).toBe(host.close())
  expect(events).toContain('scope:two')
  expect(events).toContain('scope:nested')
  second.stop()
  expect(events).not.toContain('shared')
  pending.resolve(undefined)
  await closing
  for (const name of ['one', 'two', 'failed', 'nested']) expect(events.filter(event => event === `cleanup:${name}`)).toHaveLength(1)
  expect(events.at(-1)).toBe('shared')
})

it('reports scope callback errors safely and drains resources through repeated short ownership', async () => {
  const host = appHost()
  const cleanup = vi.fn()
  const report = vi.spyOn(console, 'error').mockImplementation(() => {
    expect(() => useAppService(() => host.app, 'child')).toThrow('error reporting')
  })
  const child = defineService(() => {
    onScopeDispose(() => { throw new Error('SECRET_FIXTURE') })
    onServiceDispose(cleanup)
    return 0
  })
  try {
    installAppServices(host.app, { child }, host.register)
    for (let index = 0; index < 64; index++) {
      const owner = effectScope()
      owner.run(() => createAppService(() => host.app, 'child', []))
      owner.stop()
    }
    await host.close()
    expect(cleanup).toHaveBeenCalledTimes(64)
    expect(report).toHaveBeenCalledTimes(64)
    expect(report.mock.calls.every(([line]) => !String(line).includes('SECRET_FIXTURE'))).toBe(true)
  }
  finally {
    report.mockRestore()
  }
})
