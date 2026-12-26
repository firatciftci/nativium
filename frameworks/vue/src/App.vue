<script setup lang="ts">
import { defineAsyncComponent, ref } from "vue";

const Title = defineAsyncComponent(async () => import("./Title.vue"));

const count = ref(0);
const name = ref("");
const sent = ref("nobody");

function send(event: Event) {
  const form = new FormData(event.target as HTMLFormElement);
  sent.value = String(form.get("who"));
}
</script>

<template>
  <main>
    <Title />
    <button class="count" @click="count++">Count: {{ count }}</button>
    <input v-model="name" class="name" />
    <p class="echo">Hello, {{ name === "" ? "nobody" : name }}</p>
    <ul>
      <li v-for="index in count" :key="index">Item {{ index }}</li>
    </ul>
    <form @submit.prevent="send">
      <input name="who" value="Ada" />
      <button class="send">Send</button>
    </form>
    <p class="sent">Sent by {{ sent }}</p>
  </main>
</template>
