<script lang="ts">
  const {
    value,
    label,
    onchange,
  }: {
    value: number;
    label: string;
    onchange?: (detail: { value: number }) => unknown;
  } = $props();

  export function peek(): number {
    return value;
  }

  export async function reset(to: number): Promise<string> {
    onchange?.({ value: to });
    return `reset to ${to}`;
  }
</script>

<input
  type="range"
  aria-label={label}
  {value}
  oninput={(event) => onchange?.({ value: event.currentTarget.valueAsNumber })}
/>
