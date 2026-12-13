<script setup lang="ts">
const { data } = await useFetch("/api/greeting");
const count = ref(0);
</script>

<template>
  <main>
    <h1>{{ data?.greeting }}</h1>
    <p>
      Edit this component and save to see the change on every connected device.
    </p>
    <button @click="count++">Count: {{ count }}</button>
  </main>
</template>
