<div class="row" id="row">
  <div class="item" id="one"></div>
  <div class="item"></div>
  <div class="item match"></div>
  <div class="item match" id="two"></div>
</div>
<iframe title="frame" srcdoc="<p>frame</p>"></iframe>

<style>
  .row {
    display: flex;
    gap: 10px;
    padding: 10px;
  }

  .row:global(.flipped) {
    flex-direction: row-reverse;
  }

  .item {
    width: 20px;
    height: 10px;
    background: rgb(0, 0, 200);
    view-transition-name: auto;
    view-transition-class: tile;
  }

  .match {
    view-transition-name: match-element;
  }

  :global(::view-transition-group(*.tile)) {
    animation-duration: 0.5s;
  }
</style>
