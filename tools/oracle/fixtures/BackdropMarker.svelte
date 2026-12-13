<ul>
  <li>
    item
    <dialog class="modal" {@attach (node) => node.showModal()}>
      <ul>
        <li>inside</li>
      </ul>
    </dialog>
  </li>
  <li>
    <dialog class="modal" {@attach (node) => node.showModal()}>only</dialog>
  </li>
  <li>
    <dialog class="modal" {@attach (node) => node.showModal()}>first</dialog>
    after
  </li>
  <li>
    <div popover="manual" {@attach (node) => node.showPopover()}>pop</div>
  </li>
</ul>

<style>
  .modal {
    margin: 0;
    top: 40px;
    left: 40px;
    width: 160px;
    height: 80px;
    padding: 0;
  }

  .modal::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
</style>
