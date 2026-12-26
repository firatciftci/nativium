<script setup lang="ts">
defineProps<{ error: { statusCode: number } }>();
</script>

<template>
  <h1>{{ error.statusCode === 404 ? "Not found" : "Failed" }}</h1>
</template>
