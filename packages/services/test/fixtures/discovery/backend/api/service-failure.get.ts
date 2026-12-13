import { useDatabaseService } from '#up-nuxt/services/nitro'
import { initializationError, initialized, lifecycle, reportResults } from '../utils/fixture-state'

export default defineEventHandler(() => {
  let original = false
  let outcome: string
  try {
    outcome = useFlakyService()
  } catch (error) {
    original = error === initializationError
    outcome = original ? 'initialization failed' : 'rolling back'
  }
  const cycles = [() => useCycleAService(), () => useCycleDirectService()].map((resolve) => {
    try {
      resolve()
    } catch (error) {
      return error instanceof Error ? error.message : 'unrecognized error'
    }
    return 'cycle not detected'
  })
  return {
    original,
    outcome,
    cycles,
    attempts: initialized.flaky,
    lifecycle,
    reportResults,
    shared: useDatabaseService().label,
  }
})
