<div class="frame">
  <div class="leaf" style="width: 200px; max-height: 50px; aspect-ratio: 1">
    x
  </div>
  <div style="aspect-ratio: 1; max-height: 100px; background: tan"></div>
  <canvas width="320" height="120" style="width: 96px; max-height: 20px"
  ></canvas>
  <div class="lines" style="width: 20px; aspect-ratio: 1">a b c d e</div>
  <div class="lines" style="width: 20px; aspect-ratio: 1; min-height: 0">
    a b c d e
  </div>
  <div class="lines" style="width: 20px; aspect-ratio: 1; overflow: hidden">
    a b c d e
  </div>
  <div class="lines" style="width: 20px; aspect-ratio: 1; max-height: 30px">
    a b c d e
  </div>
  <div
    style="width: 100px; aspect-ratio: auto 2 / 1; padding: 10px; box-sizing: border-box; background: tan"
  ></div>
  <div
    style="width: 100px; aspect-ratio: 2 / 1; padding: 10px; box-sizing: border-box; background: tan"
  ></div>
  <div class="row">
    <div style="flex-grow: 1; aspect-ratio: 2; background: tan"></div>
  </div>
  <div class="row" style="height: 60px">
    <div style="aspect-ratio: 2; background: tan"></div>
    <div style="aspect-ratio: 1 / 2; min-width: 10px; background: plum"></div>
  </div>
  <div class="column" style="width: 120px">
    <div style="aspect-ratio: 3; background: tan"></div>
    <div style="aspect-ratio: 3; max-width: 60px; background: plum"></div>
  </div>
  <div class="grid">
    <div style="aspect-ratio: 1; background: tan"></div>
    <div style="aspect-ratio: 1; height: 100%; background: plum"></div>
  </div>
  <div class="abs">
    <div
      style="position: absolute; top: 0; left: 0; height: 30px; aspect-ratio: 2; background: tan"
    ></div>
    <div
      style="position: absolute; top: 0; left: 70px; bottom: 0; aspect-ratio: 1 / 2; background: plum"
    ></div>
  </div>
</div>

<style>
  .frame {
    width: 300px;
  }

  .lines {
    font: 10px/10px Ahem;
  }

  .row {
    display: flex;
    width: 300px;
  }

  .column {
    display: flex;
    flex-direction: column;
  }

  .grid {
    display: grid;
    grid-template-columns: 50px 50px;
  }

  .abs {
    position: relative;
    height: 40px;
  }
</style>
