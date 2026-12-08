import { defineService } from '../../src/runtime/index.js'

export default defineService(() => ({
  async generate(path: string) {
    return path.length
  },
}))
