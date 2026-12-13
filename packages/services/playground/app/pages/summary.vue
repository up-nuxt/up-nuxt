<script setup lang="ts">
import { useService } from '#up-nuxt/services/app'

defineOptions({ name: 'ServicesSummary' })

const shared = useService('counter')
</script>

<template>
  <main>
    <p>Shared count {{ shared.count.value }}</p>
    <NuxtLink to="/">Back to examples</NuxtLink>
  </main>
</template>
