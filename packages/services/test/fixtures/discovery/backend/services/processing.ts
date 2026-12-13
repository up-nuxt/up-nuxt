import { createService, useDatabaseService } from '#up-nuxt/services/nitro'
import { record } from '../utils/fixture-state'

interface Processing {
  left: ReturnType<typeof createWorkerService>
  right: ReturnType<typeof createWorkerService>
  shared: ReturnType<typeof useDatabaseService>
}

const definition: ReturnType<typeof defineService<() => Processing>> = defineService(() => {
  const left = createWorkerService('left')
  const right = createService('worker', 'right')
  onServiceDispose(() => {
    record('parent:cleanup')
  })
  return { left, right, shared: useDatabaseService() }
})

export default definition
