<script lang="ts">
  import Taps from "./taps.native.ts";
</script>

<button onclick={() => Taps.tap()}>Tap</button>
<p class="taps">Taps {Taps.taps}</p>
