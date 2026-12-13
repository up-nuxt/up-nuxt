import { expect, it, vi } from 'vitest'
import { createServiceContainer } from '../../src/runtime/core/container.js'
import { createService, defineService, onServiceDispose } from '../../src/runtime/index.js'

it('reports each rollback error at occurrence without replacing the initialization error or delaying retry', async () => {
  const reported = Promise.withResolvers<undefined>()
  const cleanup = Promise.withResolvers<undefined>()
  const initializationError = new Error('original')
  const syncError = new Error('sync cleanup')
  const asyncError = new Error('async cleanup')
  const report = vi.fn(() => reported.promise)
  const child = defineService(() => {
    onServiceDispose(() => {
      throw syncError
    })
  })
  let attempts = 0
  const root = defineService(() => {
    if (++attempts === 1) {
      createService(child)
      onServiceDispose(async () => {
        await cleanup.promise
        throw asyncError
      })
      throw initializationError
    }
    return {}
  })
  const container = createServiceContainer({ root, child }, { reportRollbackError: report })

  let original: unknown
  try {
    container.use('root')
  } catch (error) {
    original = error
  }
  expect(original).toBe(initializationError)
  expect(report).not.toHaveBeenCalled()
  cleanup.resolve(undefined)
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(report.mock.calls).toEqual([
    [{ serviceId: 'root', initializationError, error: asyncError }],
    [{ serviceId: 'child', initializationError, error: syncError }],
  ])
  expect(container.use('root')).toEqual({})
  const disposal = container.dispose()
  const finished = vi.fn()
  void disposal.then(finished)
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(finished).not.toHaveBeenCalled()
  reported.resolve(undefined)
  await disposal
  expect(report).toHaveBeenCalledTimes(2)
})

it('blocks reporting reentry and retains cleanup and reporting failures for shutdown', async () => {
  const initializationError = new Error('initialization failed')
  const cleanupError = new Error('cleanup failed')
  const syncFailure = new Error('report failed synchronously')
  const asyncFailure = new Error('report rejected')
  const regular = defineService(() => 42)
  const failing = defineService(() => {
    onServiceDispose(() => {
      throw cleanupError
    })
    throw initializationError
  })
  const report = vi
    .fn()
    .mockImplementationOnce(() => {
      expect(() => container.use('regular')).toThrow('during rollback error reporting')
      expect(() => container.dispose()).toThrow('during rollback error reporting')
      throw syncFailure
    })
    .mockRejectedValueOnce(asyncFailure)
  const container = createServiceContainer({ failing, regular }, { reportRollbackError: report })

  expect(() => container.use('failing')).toThrow(initializationError)
  expect(() => container.use('failing')).toThrow(initializationError)
  expect(container.use('regular')).toBe(42)
  await expect(container.dispose()).rejects.toMatchObject({
    errors: [{ errors: [cleanupError, syncFailure] }, { errors: [cleanupError, asyncFailure] }],
  })
  expect(report).toHaveBeenCalledTimes(2)
})

it('enforces the Nitro owner policy without registering unowned instances', async () => {
  const factory = vi.fn((name: string) => ({ name }))
  const worker = defineService(factory)
  const owner = defineService((): { name: string } => container.create('worker', 'owned'))
  const container = createServiceContainer({ worker, owner }, { requireOwnerForCreate: true })

  expect(() => container.create('worker', 'unowned')).toThrow('active service factory owner')
  expect(factory).not.toHaveBeenCalled()
  expect(container.use('owner')).toEqual({ name: 'owned' })
  await container.dispose()
})
