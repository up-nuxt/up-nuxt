import { initializationError, initialized, record } from '../utils/fixture-state'

export default defineService(() => {
  if (++initialized.flaky === 1) {
    createWorkerService('failed-child')
    onServiceDispose(() => {
      throw new Error('SECRET_FIXTURE_SYNC_CLEANUP')
    })
    onServiceDispose(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve))
      record('flaky:async-cleanup')
      throw new Error('SECRET_FIXTURE_ASYNC_CLEANUP')
    })
    throw initializationError
  }
  return 'recovered' as const
})
