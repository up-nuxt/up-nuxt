import { createService, useCounterService } from '#up-nuxt/services/nitro'

export default defineService(() => {
  const left = createProcessorService('left: ')
  const right = createService('processor', 'right: ')
  const counter = useCounterService()

  return {
    run(input: string) {
      return { left: left.run(input), right: right.run(input), count: counter.read() }
    },
  }
})
