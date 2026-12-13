import { useService } from '#up-nuxt/services/nitro'
import { record } from '../utils/fixture-state'

export default defineService((name: string) => {
  const database = useService('database')
  let count = 0
  onServiceDispose(async () => {
    record(`worker:${name}:start`)
    await new Promise<void>((resolve) => setImmediate(resolve))
    record(`worker:${name}:end`)
  })
  return { name, database, run: () => ++count }
})
