<script lang="ts">
  import Clock from "./clock.native.ts";
  import { dial } from "./dial.native.ts";

  let value = $state(3);
  let shown = $state(true);
  let ticks = $state(0);
  let zone = $state("");
  let isListening = $state(false);

  $effect(() => {
    if (!isListening) return;
    return Clock.on("tick", (detail) => {
      ticks = detail.count;
    });
  });
</script>

{#if shown}
  <div
    class="dial"
    style="width: 120px; height: 40px; padding: 4px"
    aria-label="Volume"
    {@attach dial(() => ({
      value,
      label: `Volume ${value}`,
      onchange: (detail) => {
        value = detail.value;
      },
      onconfirm: (detail) => detail.value > 5,
    }))}
  >
    <span class="caption">Dial</span>
  </div>
{/if}
<p class="state">{value}|{ticks}|{zone}</p>
<button class="more" onclick={() => (value += 1)}>More</button>
<button class="hide" onclick={() => (shown = false)}>Hide</button>
<button class="listen" onclick={() => (isListening = !isListening)}
  >Listen</button
>
<button
  class="zone"
  onclick={async () => {
    zone = await Clock.zone("Paris");
  }}>Zone</button
>
