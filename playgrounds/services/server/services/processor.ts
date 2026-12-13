export default defineService((prefix: string) => {
  const values: string[] = []
  onServiceDispose(() => {
    values.length = 0
  })
  return {
    run(input: string) {
      const result = prefix + input
      values.push(result)
      return { result, processed: values.length }
    },
  }
})
