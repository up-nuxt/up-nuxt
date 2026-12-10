import { useDatabaseService, useService } from '#up-nuxt/services/nitro'
import { defineEventHandler } from 'h3'
import { initialized } from '../utils/fixture-state'

export default defineEventHandler(async (event) => {
  await Promise.resolve()
  const named = useDatabaseService()
  const generic = useService('database')
  return {
    same: named === generic && named === useAliasService() && named === event.context.fixtureProbe,
    count: named.increment(),
    initialized: initialized.database,
    label: generic.label,
  }
})
