import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { bindSsrClose, closeSsrApps } from '../../src/runtime/app/response.js'

it('awaits each App on an event once and removes the native listeners on normal completion', async () => {
  const res = Object.assign(new EventEmitter(), { writableFinished: true })
  res.writableFinished = false
  const event = { node: { res } }
  const pending = Promise.withResolvers<undefined>()
  const first = vi.fn(async () => {
    await pending.promise
  })
  const second = vi.fn(async () => {})
  bindSsrClose(event, first)
  bindSsrClose(event, second)
  expect(res.listenerCount('close')).toBe(1)
  expect(res.listenerCount('finish')).toBe(1)
  res.writableFinished = true
  res.emit('finish')
  const complete = closeSsrApps(event)
  expect(complete).toBeInstanceOf(Promise)
  expect(complete).toBe(closeSsrApps(event))
  expect(first).toHaveBeenCalledOnce()
  expect(second).toHaveBeenCalledOnce()
  expect(res.listenerCount('close')).toBe(0)
  expect(res.listenerCount('finish')).toBe(0)
  const resolved = vi.fn()
  void complete?.then(resolved)
  await Promise.resolve()
  expect(resolved).not.toHaveBeenCalled()
  pending.resolve(undefined)
  await complete
  expect(resolved).toHaveBeenCalledOnce()
})

it('marks a Nitro-only response closed without reading its Node response or creating a Promise', () => {
  const node = vi.fn(() => {
    throw new Error('ordinary responses need no listeners')
  })
  const event = {
    get node() {
      return node()
    },
  }
  expect(closeSsrApps(event)).toBeUndefined()
  expect(closeSsrApps(event)).toBeUndefined()
  expect(node).not.toHaveBeenCalled()
  const close = vi.fn(async () => {})
  // An internal/non-Node event also has to reject future initialization.
  bindSsrClose(event, close)
  expect(close).toHaveBeenCalledOnce()
  expect(node).not.toHaveBeenCalled()
})

it('closes late registrations synchronously and observes failed cleanup without extending completed responses', async () => {
  const event = { node: { res: new EventEmitter() } }
  const first = vi.fn(async () => {})
  bindSsrClose(event, first)
  const completion = closeSsrApps(event)
  await completion
  const pending = Promise.withResolvers<undefined>()
  const late = vi.fn(() => pending.promise)
  const failure = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    bindSsrClose(event, late)
    bindSsrClose(event, async () => {
      throw new Error('private cleanup failure')
    })
    expect(late).toHaveBeenCalledOnce()
    expect(closeSsrApps(event)).toBe(completion)
    await completion
    pending.resolve(undefined)
    expect(failure.mock.calls).toEqual([['[up-nuxt/services] Late SSR App cleanup failed.']])
  } finally {
    failure.mockRestore()
  }
})

it('closes on premature Node response termination and rejects late registration by invoking close immediately', async () => {
  const res = new EventEmitter()
  const event = { node: { res } }
  const first = vi.fn(async () => {})
  const late = vi.fn(async () => {})
  bindSsrClose(event, first)
  res.emit('close')
  expect(first).toHaveBeenCalledOnce()
  bindSsrClose(event, late)
  expect(late).toHaveBeenCalledOnce()
  await closeSsrApps(event)
  expect(first).toHaveBeenCalledOnce()
  expect(res.listenerCount('finish')).toBe(0)
})
