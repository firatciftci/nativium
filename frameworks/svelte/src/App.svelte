<script lang="ts">
  let count = $state(0);
  let name = $state("");
</script>

<main>
  <h1>Svelte</h1>
  <button class="count" onclick={() => count++}>Count: {count}</button>
  <input class="name" bind:value={name} />
  <p class="echo">Hello, {name === "" ? "nobody" : name}</p>
  <ul>
    {#each { length: count }, index (index)}
      <li>Item {index + 1}</li>
    {/each}
  </ul>
</main>
