<script lang="ts">
  import "@nativium/ui/alert-dialog";
  import "@nativium/ui/elements.css";
  import "@nativium/ui/baseline.css";
  import type {} from "@nativium/ui/svelte";

  let count = $state(0);
</script>

<main>
  <h1>Welcome to Nativium</h1>
  <p>
    Edit this component and save to see the change on every connected device.
  </p>
  <button onclick={() => count++}>Count: {count}</button>
  <button class="secondary" commandfor="reset" command="--show">Reset</button>
  <nv-alert-dialog
    id="reset"
    class="dialog"
    aria-labelledby="reset-title"
    onclose={(event) => {
      if (event.currentTarget.returnValue === "reset") count = 0;
    }}
  >
    <form method="dialog">
      <h2 id="reset-title" class="title">Reset the count?</h2>
      <p>The count goes back to zero.</p>
      <div class="actions">
        <button class="secondary" value="cancel">Cancel</button>
        <button value="reset">Reset</button>
      </div>
    </form>
  </nv-alert-dialog>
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

  .secondary {
    background: #eeeeee;
    color: #222222;
  }

  .dialog {
    width: calc(100% - 48px);
    max-width: 320px;
    padding: 24px;
    border-radius: 16px;
  }

  form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .title {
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
