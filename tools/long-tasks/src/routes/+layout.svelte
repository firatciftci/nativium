<script lang="ts">
  import { onNavigate } from "$app/navigation";
  import "#lib/app.css";

  const { children } = $props();

  onNavigate(
    (navigation) =>
      new Promise((resolve) => {
        document.startViewTransition(async () => {
          resolve();
          await navigation.complete;
        });
      }),
  );
</script>

{@render children()}
