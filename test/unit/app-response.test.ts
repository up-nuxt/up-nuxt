import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { bindSsrClose, closeSsrApps } from '../../src/runtime/app/response.js'

it('awaits each App on an event once and removes the native listeners on normal completion', async () => {
  const res = Object.assign(new EventEmitter(), { writableFinished: true })
  res.writableFinished = false
  const event = { node: { res } }
  const pending = Promise.withResolvers<undefined>()
  const first = vi.fn(async () => { await pending.promise })
  const second = vi.fn(async () => {})
  bindSsrClose(event, first)
  bindSsrClose(event, second)
  expect(res.listenerCount('close')).toBe(1)
  expect(res.listenerCount('finish')).toBe(1)
  res.writableFinished = true
  res.emit('finish')
  const complete = closeSsrApps(event)
  expect(complete).toBe(closeSsrApps(event))
  expect(first).toHaveBeenCalledOnce()
  expect(second).toHaveBeenCalledOnce()
  expect(res.listenerCount('close')).toBe(0)
  expect(res.listenerCount('finish')).toBe(0)
  const resolved = vi.fn()
  void complete.then(resolved)
  await Promise.resolve()
  expect(resolved).not.toHaveBeenCalled()
  pending.resolve(undefined)
  await complete
  expect(resolved).toHaveBeenCalledOnce()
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
