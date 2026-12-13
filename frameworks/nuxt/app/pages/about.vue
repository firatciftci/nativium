<script setup lang="ts">
const { data } = await useFetch("/api/message");
</script>

<template>
  <main>
    <h1>About</h1>
    <p class="message">{{ data?.message }}</p>
    <NuxtLink class="home" to="/">Home</NuxtLink>
  </main>
</template>
