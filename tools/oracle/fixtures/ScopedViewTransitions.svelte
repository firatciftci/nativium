<div class="scope" id="first">
  <div class="a" id="a"></div>
  <div class="d" id="d"></div>
</div>
<div class="b" id="b"></div>
<div class="scope second" id="second">
  <div class="c" id="c"></div>
</div>

<style>
  .scope {
    margin: 20px;
    width: 200px;
    height: 100px;
    padding: 3px;
    border: 5px solid rgb(0, 0, 200);
    border-radius: 6px;
    background: rgb(250, 220, 220);
  }

  .second {
    position: relative;
    width: 120px;
    height: 60px;
    border-width: 1px;
  }

  .a {
    width: 20px;
    height: 10px;
    background: rgb(0, 0, 0);
    view-transition-name: a;
  }

  .a:global(.moved) {
    margin-left: 50px;
    width: 40px;
  }

  .d {
    width: 30px;
    height: 8px;
    background: rgb(0, 150, 0);
    view-transition-name: d;
    view-transition-class: dee;
  }

  .b {
    width: 30px;
    height: 10px;
    background: rgb(0, 150, 0);
    view-transition-name: b;
  }

  .c {
    width: 10px;
    height: 10px;
    margin: 4px;
    background: rgb(200, 0, 0);
    view-transition-name: c;
  }

  .c:global(.moved) {
    margin-left: 60px;
  }

  :global(::view-transition-group(*.dee)) {
    animation-duration: 0.5s;
  }
</style>
