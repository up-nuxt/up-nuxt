export default defineService((seconds: number) => {
  const remaining = ref(seconds)
  const timer = setInterval(() => {
    if (remaining.value > 0) remaining.value--
    else clearInterval(timer)
  }, 1000)
  onServiceDispose(() => {
    clearInterval(timer)
  })
  return { remaining: readonly(remaining) }
})
