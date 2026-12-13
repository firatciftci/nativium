<div class="card" id="card"></div>
<div class="other" id="other"></div>
<div class="fresh" id="fresh"></div>
<div class="plain" id="plain"></div>

<style>
  .card {
    view-transition-name: card;
    view-transition-class: tile;
    position: absolute;
    left: 20px;
    top: 30px;
    width: 100px;
    height: 50px;
    background: rgb(200, 0, 0);
  }

  .card:global(.moved) {
    left: 150px;
    top: 200px;
    width: 160px;
    height: 120px;
    transform: rotate(10deg);
    writing-mode: vertical-rl;
  }

  .other {
    view-transition-name: other;
    position: absolute;
    left: 10px;
    top: 400px;
    width: 40px;
    height: 40px;
    background: rgb(0, 0, 200);
  }

  .other:global(.gone) {
    display: none;
  }

  .fresh {
    view-transition-name: fresh;
    display: none;
    position: absolute;
    left: 200px;
    top: 500px;
    width: 30px;
    height: 60px;
    background: rgb(0, 150, 0);
  }

  .fresh:global(.shown) {
    display: block;
  }

  .plain {
    width: 10px;
    height: 10px;
  }

  :global(::view-transition-old(card)) {
    animation-duration: 0.5s;
  }

  :global(::view-transition-group(.tile)) {
    animation-timing-function: linear;
  }

  :global(html:active-view-transition-type(slide)::view-transition-new(fresh)) {
    animation-delay: 50ms;
  }

  :global(:active-view-transition) .plain {
    width: 20px;
  }
</style>
