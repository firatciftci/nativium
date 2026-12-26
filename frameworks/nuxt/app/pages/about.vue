<script setup lang="ts">
const { data } = await useFetch("/api/message");
const missing = "/missing";
</script>

<template>
  <main>
    <h1>About</h1>
    <p class="message">{{ data?.message }}</p>
    <NuxtLink class="home" to="/">Home</NuxtLink>
    <NuxtLink class="to-form" to="/form">Form</NuxtLink>
    <NuxtLink class="to-moved" to="/moved">Moved</NuxtLink>
    <NuxtLink class="to-broken" to="/broken">Broken</NuxtLink>
    <NuxtLink class="to-missing" :to="missing">Missing</NuxtLink>
    <a class="to-sign-in" href="/sign-in">Sign in</a>
  </main>
</template>
