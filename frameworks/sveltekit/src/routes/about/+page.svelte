<script lang="ts">
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<main>
  <h1>About</h1>
  <p class="message">{data.message}</p>
  <a class="home" href="/">Home</a>
</main>
