import { defineEventHandler, getQuery } from 'h3'
import { useDatabaseService } from '#up-nuxt/services/nitro'
import { initializationError } from '../utils/fixture-state'

export default defineEventHandler(async (event) => {
  if ('rollback' in getQuery(event)) {
    try {
      useFlakyService()
    } catch (error) {
      if (error !== initializationError) throw error
    }
  }
  const app = useNitroApp()
  await Promise.all([app.hooks.callHook('close'), app.hooks.callHook('close')])
  try {
    useDatabaseService()
    return { closed: false }
  } catch (error) {
    return { closed: error instanceof Error && error.message.includes('disposing or disposed') }
  }
})
