export default defineService(() => {
  const count = ref(0)
  return { count: readonly(count), increment: () => ++count.value }
})
