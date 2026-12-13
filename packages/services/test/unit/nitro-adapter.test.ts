import { expect, it, vi } from 'vitest'
import { defineService, onServiceDispose } from '../../src/runtime/index.js'
import { installNitroServices, useNitroService } from '../../src/runtime/nitro/adapter.js'

function appHost() {
  const close = vi.fn<(name: 'close', callback: () => Promise<void>) => void>()
  const app = {
    hooks: {
      hook: close,
      async callHookWith(
        caller: (listeners: [], args: [Error, { tags: string[] }]) => Promise<void>,
        _name: 'error',
        ...args: [Error, { tags: string[] }]
      ) {
        await caller([], args)
      },
    },
  }
  return { app, close }
}

it('keys containers by Nitro App identity and binds one close callback per app', async () => {
  const cleanup = vi.fn()
  const factory = vi.fn(() => {
    onServiceDispose(cleanup)
    return {}
  })
  const definition = defineService(factory)
  const registry = { shared: definition, alias: definition }
  const first = appHost()
  const second = appHost()
  const lookup = (host: typeof first) => useNitroService(() => host.app, 'shared')

  expect(() => lookup(first)).toThrow('startup plugin')
  expect(() =>
    useNitroService(() => {
      throw new ReferenceError('initialization')
    }, 'shared'),
  ).toThrow('before Nitro startup')
  installNitroServices(first.app, registry)
  installNitroServices(first.app, registry)
  installNitroServices(second.app, registry)
  expect(first.close).toHaveBeenCalledOnce()
  expect(second.close).toHaveBeenCalledOnce()
  expect(factory).not.toHaveBeenCalled()

  const firstValue = lookup(first)
  const secondValue = lookup(second)
  expect(firstValue).not.toBe(secondValue)
  expect(useNitroService(() => first.app, 'alias')).toBe(firstValue)
  const close = first.close.mock.calls[0]?.[1]
  expect(close).toBeDefined()
  await Promise.all([close?.(), close?.()])
  expect(cleanup).toHaveBeenCalledOnce()
  installNitroServices(first.app, registry)
  expect(() => lookup(first)).toThrow('disposing or disposed')
  expect(lookup(second)).toBe(secondValue)
  await second.close.mock.calls[0]?.[1]()
  expect(cleanup).toHaveBeenCalledTimes(2)
})
