export default defineService((initial: number) => {
  const shared = useCounterService()
  const count = ref(initial)
  function increment() {
    count.value++
    shared.increment()
  }
  return { count: readonly(count), increment }
})
