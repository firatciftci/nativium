<script lang="ts">
  import type { PageProps } from "./$types";

  let { params }: PageProps = $props();
</script>

<main>
  <h1>Person</h1>
  <p class="name">{params.name}</p>
</main>
