<script setup lang="ts">
const first = createFixtureOwnedService('browser-first', 10)
const second = createFixtureOwnedService('browser-failure', 20)
</script>

<template>
  <button
    id="first-owned"
    type="button"
    @click="first.increment()"
  >
    {{ first.count.value }}
  </button>
  <p id="second-owned">{{ second.count.value }}</p>
</template>
