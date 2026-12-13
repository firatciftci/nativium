<script setup lang="ts">
import { ref } from "vue";

const count = ref(0);
const name = ref("");
</script>

<template>
  <main>
    <h1>Vue</h1>
    <button class="count" @click="count++">Count: {{ count }}</button>
    <input v-model="name" class="name" />
    <p class="echo">Hello, {{ name === "" ? "nobody" : name }}</p>
    <ul>
      <li v-for="index in count" :key="index">Item {{ index }}</li>
    </ul>
  </main>
</template>
