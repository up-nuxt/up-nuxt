import { defineService } from '@up-nuxt/services/runtime'

const required = defineService((name: string) => name)
const optional = defineService(() => 42)
function choose(requiredArgument: boolean) {
  return requiredArgument ? required : optional
}

export default choose(true)
