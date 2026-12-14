<script lang="ts">
  import { onMount } from "svelte";

  onMount(() => {
    location.hash = "#first";
    location.hash = "#chosen";
  });
</script>

<p id="first">first</p>
<section>
  <p id="chosen">chosen</p>
  <p class="after">after</p>
</section>
<p class="missing">missing</p>

<style>
  p {
    width: 120px;
    margin: 4px 0;
  }

  p:target {
    width: 180px;
    color: rgb(200 0 0);
  }

  :target + .after {
    width: 160px;
  }

  section:has(:target) {
    padding-left: 12px;
  }

  :not(:target).missing {
    width: 140px;
  }
</style>
