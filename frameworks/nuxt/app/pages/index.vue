<script setup lang="ts">
const { data } = await useFetch("/api/items");
const count = ref(0);
const name = ref("");
</script>

<template>
  <main>
    <h1>Nuxt</h1>
    <img src="/picture.svg" alt="" width="24" height="24" />
    <button class="count" @click="count++">Count: {{ count }}</button>
    <input v-model="name" class="name" />
    <p class="echo">Hello, {{ name === "" ? "nobody" : name }}</p>
    <ul>
      <li v-for="item in data?.items ?? []" :key="item">{{ item }}</li>
    </ul>
    <NuxtLink class="about" to="/about">About</NuxtLink>
  </main>
</template>
