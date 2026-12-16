<div class="outer" id="outer">
  <div class="inner" id="inner"></div>
  <div class="leaving" id="leaving"></div>
  <div class="box" id="box">
    <div class="near" id="near"></div>
    <div class="named" id="named"></div>
  </div>
</div>
<div class="scoped">
  <div class="hidden"></div>
</div>

<style>
  .outer {
    view-transition-name: outer;
    view-transition-group: contain;
    position: absolute;
    left: 20px;
    top: 30px;
    width: 200px;
    height: 150px;
    border: 4px solid rgb(0, 0, 0);
    border-left-width: 6px;
    border-radius: 8px;
    background: rgb(220, 220, 220);
  }

  .outer:global(.moved) {
    left: 60px;
    top: 80px;
    width: 240px;
    border-width: 2px;
    border-radius: 12px;
  }

  .inner {
    view-transition-name: inner;
    position: absolute;
    left: 10px;
    top: 12px;
    width: 40px;
    height: 30px;
    background: rgb(200, 0, 0);
  }

  .inner:global(.moved) {
    left: 120px;
    transform: rotate(15deg);
  }

  .leaving {
    view-transition-name: leaving;
    position: absolute;
    left: 60px;
    top: 50px;
    width: 20px;
    height: 20px;
    background: rgb(0, 0, 200);
  }

  .leaving:global(.moved) {
    display: none;
  }

  .box {
    view-transition-name: box;
    position: absolute;
    left: 20px;
    top: 80px;
    width: 120px;
    height: 50px;
  }

  .near {
    view-transition-name: near;
    view-transition-group: nearest;
    width: 30px;
    height: 20px;
    background: rgb(0, 150, 0);
  }

  .named {
    view-transition-name: named;
    view-transition-group: outer;
    width: 25px;
    height: 15px;
    background: rgb(150, 0, 150);
  }

  .scoped {
    view-transition-scope: all;
  }

  .hidden {
    view-transition-name: hidden;
    width: 10px;
    height: 10px;
  }

  :global(::view-transition-group-children(outer)) {
    overflow: clip;
  }
</style>
