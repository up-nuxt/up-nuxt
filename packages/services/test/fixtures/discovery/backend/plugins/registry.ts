import { defineNitroPlugin } from 'nitropack/runtime'
import { useCounterService, useDatabaseService } from '#up-nuxt/services/nitro'
import { record, reportResults } from '../utils/fixture-state'

function probeModuleScope() {
  try {
    useDatabaseService()
  } catch (error) {
    if (error instanceof Error && error.message.includes('before Nitro startup')) return true
    throw error
  }
  return false
}

const startupDiagnostic = probeModuleScope()

export default defineNitroPlugin((app) => {
  if (!startupDiagnostic) throw new Error('Nitro resolved a service at module scope.')
  record(`plugin:${useCounterService()}`)
  let rollbackReports = 0
  app.hooks.hook('error', async (error, context) => {
    if (!Array.isArray(context.tags) || !context.tags.includes('up-nuxt/services')) return
    const stage = context.tags.includes('rollback') ? 'rollback' : 'shutdown'
    record(`report:${stage}:${error.message}`)
    if (stage === 'rollback') {
      await Promise.resolve()
      try {
        useDatabaseService()
      } catch (reason) {
        reportResults.push(
          reason instanceof Error && reason.message.includes('error reporting')
            ? 'resolution blocked'
            : 'wrong error',
        )
      }
      try {
        await app.hooks.callHook('close')
      } catch (reason) {
        reportResults.push(
          reason instanceof Error && reason.message.includes('error reporting')
            ? 'disposal blocked'
            : 'wrong error',
        )
      }
      if (++rollbackReports === 1) throw new Error('SECRET_FIXTURE_REPORTER')
    }
  })
})
