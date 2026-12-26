<script lang="ts">
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<main>
  <h1>About</h1>
  <p class="message">{data.message}</p>
  <a class="home" href="/">Home</a>
  <a class="to-form" href="/form">Form</a>
  <a class="to-moved" href="/moved">Moved</a>
  <a class="to-broken" href="/broken">Broken</a>
  <a class="to-missing" href="/missing">Missing</a>
  <a class="to-sign-in" href="/sign-in" data-sveltekit-reload>Sign in</a>
</main>
