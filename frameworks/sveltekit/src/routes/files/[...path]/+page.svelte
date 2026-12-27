<script lang="ts">
  import type { PageProps } from "./$types";

  let { params }: PageProps = $props();
</script>

<main>
  <h1>File</h1>
  <p class="path">{params.path}</p>
</main>
