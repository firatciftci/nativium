<script lang="ts">
  import { page } from "$app/state";
</script>

<h1>{page.status === 404 ? "Not found" : "Failed"}</h1>
