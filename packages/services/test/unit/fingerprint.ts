import { defineService } from '../../src/runtime/index.js'

let initializations = 0

export function getInitializations() {
  return initializations
}

export default defineService(() => {
  initializations++
  return {
    async generate(path: string) {
      return path.length
    },
  }
})
