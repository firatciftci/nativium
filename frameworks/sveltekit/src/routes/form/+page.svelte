<script lang="ts">
  import type { PageProps } from "./$types";
  import { enhance } from "$app/forms";

  let { data, form }: PageProps = $props();
</script>

<main>
  <h1>Form</h1>
  <p class="user">Signed in: {data.user}</p>
  <p class="sent">{form?.sent ?? "Not sent"}</p>
  <form method="post" use:enhance>
    <input name="who" value="Ada" />
    <button class="send">Send</button>
  </form>
  <form method="post">
    <input name="who" value="Bob" />
    <button class="post">Post</button>
  </form>
  <a class="again" href="/form?again=1" data-sveltekit-reload>Again</a>
</main>
