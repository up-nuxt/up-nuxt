import { useProcessingService } from '#up-nuxt/services/nitro'

export default defineEventHandler(() => useProcessingService().run('demo'))
