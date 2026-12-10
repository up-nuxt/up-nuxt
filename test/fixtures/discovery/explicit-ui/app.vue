<script setup lang="ts">
import { useService, useTitleService } from '#up-nuxt/services/app'

const title: 'EXPLICIT_APP_SERVICE' = useTitleService()
if (title !== useService('title')) throw new Error('Explicit App accessors differed.')
</script>

<template>
  <div>{{ title }}</div>
</template>
