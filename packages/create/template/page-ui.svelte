<script lang="ts">
  import { AlertDialog } from "bits-ui";

  let count = $state(0);
</script>

<main>
  <h1>Welcome to Nativium</h1>
  <p>
    Edit this component and save to see the change on every connected device.
  </p>
  <button onclick={() => count++}>Count: {count}</button>
  <AlertDialog.Root>
    <AlertDialog.Trigger class="button secondary">Reset</AlertDialog.Trigger>
    <AlertDialog.Portal>
      <AlertDialog.Overlay class="overlay" />
      <AlertDialog.Content class="dialog">
        <AlertDialog.Title class="title">Reset the count?</AlertDialog.Title>
        <AlertDialog.Description
          >The count goes back to zero.</AlertDialog.Description
        >
        <div class="actions">
          <AlertDialog.Cancel class="button secondary"
            >Cancel</AlertDialog.Cancel
          >
          <AlertDialog.Action class="button" onclick={() => (count = 0)}
            >Reset</AlertDialog.Action
          >
        </div>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>
</main>

<style>
  main {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: calc(env(safe-area-inset-top) + 48px) 24px 24px;
    font-family: system-ui;
    text-align: center;
  }

  h1 {
    font-size: 2rem;
    font-weight: 700;
  }

  button,
  :global(.button) {
    padding: 12px 20px;
    border: none;
    border-radius: 12px;
    background: #1a6e5b;
    color: white;
    font-size: 1rem;
  }

  :global(.button.secondary) {
    background: #eeeeee;
    color: #222222;
  }

  :global(.overlay) {
    position: fixed;
    inset: 0;
    background: #0006;
  }

  :global(.dialog) {
    position: fixed;
    top: 50%;
    left: 50%;
    translate: -50% -50%;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: calc(100% - 48px);
    max-width: 320px;
    padding: 24px;
    border-radius: 16px;
    background: white;
    font-family: system-ui;
  }

  :global(.title) {
    font-size: 1.25rem;
    font-weight: 600;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 8px;
  }
</style>
