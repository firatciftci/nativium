<script lang="ts">
  let count = $state(0);
  let name = $state("");
  let sent = $state("nobody");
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
  <form
    onsubmit={(event) => {
      event.preventDefault();
      sent = String(new FormData(event.currentTarget).get("who"));
    }}
  >
    <input name="who" value="Ada" />
    <button class="send">Send</button>
  </form>
  <p class="sent">Sent by {sent}</p>
</main>
