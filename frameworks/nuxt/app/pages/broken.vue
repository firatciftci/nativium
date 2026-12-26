<script setup lang="ts">
const { error } = await useFetch("/api/broken");
if (error.value != null) throw createError({ statusCode: 503, fatal: true });
</script>

<template>
  <h1>Broken</h1>
</template>
