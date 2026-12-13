const definition: ReturnType<typeof defineService<() => void>> = defineService(() => {
  useCycleDirectService()
})

export default definition
