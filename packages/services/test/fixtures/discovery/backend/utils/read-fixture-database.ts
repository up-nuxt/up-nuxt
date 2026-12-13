import { useService } from '#up-nuxt/services/nitro'

export function readFixtureDatabase() {
  return useService('database')
}
