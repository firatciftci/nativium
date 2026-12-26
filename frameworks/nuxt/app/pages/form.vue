<script setup lang="ts">
const { data, refresh } = await useFetch("/api/user");
const sent = ref("Not sent");

async function send(event: Event) {
  const body = new FormData(event.target as HTMLFormElement);
  sent.value = (await $fetch("/api/send", { method: "POST", body })).sent;
  await refresh();
}
</script>

<template>
  <main>
    <h1>Form</h1>
    <p class="user">Signed in: {{ data?.user }}</p>
    <p class="sent">{{ sent }}</p>
    <form @submit.prevent="send">
      <input name="who" value="Ada" />
      <button class="send">Send</button>
    </form>
    <form method="post" action="/api/post">
      <input name="who" value="Bob" />
      <button class="post">Post</button>
    </form>
    <a class="again" href="/form?again=1">Again</a>
  </main>
</template>
