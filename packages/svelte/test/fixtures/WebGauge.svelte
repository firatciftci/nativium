<script lang="ts">
  const { level, caption }: { level: number; caption?: string } = $props();

  export function nudge(): void {}

  export async function measure(): Promise<number> {
    return level;
  }
</script>

<meter aria-label={caption} value={level} max="100"></meter>
