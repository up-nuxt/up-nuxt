<script setup lang="ts">
defineOptions({ name: 'ServicesHome' })

const shared = useCounterService()
const visible = ref(true)
</script>

<template>
  <main>
    <h1>Application services</h1>
    <button
      type="button"
      @click="shared.increment()"
    >
      Shared count {{ shared.count.value }}
    </button>
    <button
      type="button"
      @click="visible = !visible"
    >
      {{ visible ? 'Unmount examples' : 'Mount examples' }}
    </button>
    <template v-if="visible">
      <LocalScores />
      <ClientOnly>
        <Countdown />
      </ClientOnly>
    </template>
    <NuxtLink to="/summary">View shared count</NuxtLink>
  </main>
</template>
