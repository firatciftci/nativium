<script lang="ts">
  let count = $state(0);
</script>

<main>
  <h1>Welcome to Nativium</h1>
  <p>
    Edit this component and save to see the change on every connected device.
  </p>
  <button onclick={() => count++}>Count: {count}</button>
</main>

<style>
  :global(:root) {
    font-family: system-ui;
  }

  main {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: calc(env(safe-area-inset-top) + 48px)
      calc(env(safe-area-inset-right) + 24px)
      calc(env(safe-area-inset-bottom) + 24px)
      calc(env(safe-area-inset-left) + 24px);
    text-align: center;
  }

  h1 {
    font-size: 2rem;
    font-weight: 700;
  }

  button {
    padding: 12px 20px;
    border: none;
    border-radius: 12px;
    background: #1a6e5b;
    color: white;
    font-size: 1rem;
  }
</style>
