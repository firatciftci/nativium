<script lang="ts">
  let first = $state<HTMLButtonElement>();
  let second = $state<HTMLButtonElement>();
</script>

<div class="bar">
  <button class="b1" bind:this={first}>a</button>
  <button class="b2" bind:this={second}>b</button>
  <div class="named">c</div>
  <button class="b3" popovertarget="p5">i</button>
  <button class="b4" commandfor="p6" command="show-popover">j</button>
</div>
<div
  popover="manual"
  class="p1"
  {@attach (node) => node.showPopover({ source: first })}
>
  d
</div>
<div
  popover="manual"
  class="p2"
  {@attach (node) => node.showPopover({ source: second })}
>
  e
</div>
<div popover="manual" class="p3" {@attach (node) => node.showPopover()}>f</div>
<div
  popover="manual"
  class="p4"
  {@attach (node) => node.showPopover({ source: first })}
>
  g
</div>
<div popover="manual" id="p5" class="p5">k</div>
<div popover="manual" id="p6" class="p6">l</div>
<div
  {@attach () => {
    for (const name of [".b3", ".b4"])
      document.querySelector<HTMLButtonElement>(name)?.click();
  }}
></div>
<dialog class="modal" {@attach (node) => node.showModal()}>h</dialog>

<style>
  .bar {
    display: flex;
    gap: 10px;
    margin: 40px 0 0 30px;
    transform: translateX(15px);
  }

  button {
    width: 60px;
    height: 30px;
    padding: 0;
  }

  .named {
    anchor-name: --named;
    width: 40px;
    height: 20px;
  }

  [popover] {
    padding: 0;
    border: 0;
    width: 50px;
    height: 20px;
  }

  .p1 {
    margin: 0;
    position-area: bottom span-right;
  }

  .p2 {
    margin: 0;
    inset: auto;
    top: anchor(bottom);
    left: anchor(center);
  }

  .p3 {
    margin: 0;
    inset: auto;
    position-anchor: --named;
    top: anchor(top);
    right: anchor(left);
  }

  .p4 {
    position-area: top;
  }

  .p5,
  .p6 {
    margin: 0;
    position-area: bottom;
  }

  .p6 {
    position-area: top span-left;
  }

  .modal {
    padding: 0;
    border: 0;
    width: 30px;
    height: 30px;
    margin: 0;
    position-anchor: --named;
    position-area: right;
  }
</style>
