<script setup lang="ts">
defineOptions({ name: 'FixtureOtherPage' })

const counter = useFixtureCounterService()
const app = useNuxtApp()
</script>

<template>
  <main>
    <p id="other">{{ counter.count.value }}:{{ counter.observed.value }}</p>
    <button
      id="shared-other"
      type="button"
      @click="counter.increment()"
    >
      Increment again
    </button>
    <button
      id="unmount"
      type="button"
      @click="app.vueApp.unmount()"
    >
      Unmount
    </button>
  </main>
</template>
