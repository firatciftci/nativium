<div class="port relative" data-scroll>
  <div class="abs" style="left: 300px; top: 250px"></div>
</div>
<div class="outer">
  <div class="port" data-scroll>
    <div class="abs" style="left: 300px; top: 250px"></div>
  </div>
</div>
<div class="port relative" data-scroll>
  <div
    class="abs"
    style="left: 10px; top: 10px; transform: translate(400px, 300px)"
  ></div>
</div>
<div class="port" data-scroll>
  <div class="box" style="transform: scale(3); transform-origin: 0 0"></div>
</div>
<div class="port relative" data-scroll>
  <div class="clip" style="overflow: clip">
    <div class="abs" style="left: 300px; top: 250px"></div>
    <div class="big"></div>
  </div>
</div>
<div class="port relative" data-scroll>
  <div class="clip" style="overflow-x: clip">
    <div class="big"></div>
  </div>
</div>
<div class="port" data-scroll>
  <div class="fixed"></div>
</div>
<div class="port" data-scroll style="transform: translateZ(0)">
  <div class="fixed"></div>
</div>
<div class="port" data-scroll>
  <div class="box" style="margin-bottom: 300px"></div>
</div>
<div class="port" data-scroll style="padding: 10px">
  <div class="box" style="height: 200px; margin-bottom: 30px"></div>
</div>
<div class="port" data-scroll>
  <div class="box" style="position: relative; left: 250px; top: 180px"></div>
</div>
<div class="port relative" data-scroll>
  <div class="abs" style="left: -100px; top: -100px"></div>
</div>
<div class="port relative" data-scroll style="padding: 20px">
  <div>
    <div class="abs" style="right: -150px; bottom: -120px"></div>
  </div>
</div>
<div class="port relative" data-scroll>
  <div
    class="abs"
    style="left: 20px; top: 20px; width: 50px; height: 50px; margin: 40px"
  ></div>
</div>
<div class="port" data-scroll style="display: flex">
  <div class="box" style="margin-right: 200px; flex: none"></div>
</div>
<div class="port relative" data-scroll style="overflow: hidden">
  <div class="abs" style="left: 300px; top: 250px"></div>
</div>
<div class="port" data-scroll>
  <div>
    <div class="box" style="margin-bottom: 200px"></div>
  </div>
</div>
<div class="port" data-scroll>
  <div style="padding-bottom: 1px">
    <div class="box" style="margin-bottom: 200px"></div>
  </div>
</div>
<div class="port" data-scroll>
  <div class="box" style="margin-right: 200px"></div>
</div>
<div class="port" data-scroll>
  <div class="box" style="margin-bottom: 200px"></div>
  <div class="box"></div>
</div>
<div class="port" data-scroll style="display: grid">
  <div class="box" style="margin-bottom: 200px"></div>
</div>
<div class="port relative" data-scroll>
  <div
    class="abs"
    style="left: 0; top: 0; transform: scale(5); transform-origin: 0 0"
  ></div>
</div>
<div class="port" data-scroll>
  <div style="transform: translateX(300px)">
    <div class="box" style="margin-bottom: 150px"></div>
  </div>
</div>
<div class="port" data-scroll>
  <div class="box" style="transform: rotate(45deg); width: 200px"></div>
</div>
<div class="port relative" data-scroll>
  <div
    class="abs"
    style="left: 0; top: 0; offset-path: ray(135deg closest-side); offset-distance: 400px"
  ></div>
</div>
<div class="port relative" data-scroll>
  <div
    class="abs"
    style="left: 20px; top: 10px; offset-path: ray(135deg closest-side); offset-distance: 400px; offset-rotate: 0deg"
  ></div>
</div>
<div class="port relative" data-scroll>
  <div
    class="abs"
    style="left: 0; top: 0; offset-path: ray(135deg closest-side); offset-distance: 400px; offset-rotate: 0deg; offset-position: 0 0"
  ></div>
</div>
<div class="port relative" data-scroll>
  <div
    class="abs"
    style="left: 0; top: 0; offset-path: ray(90deg closest-side); offset-distance: 400px; offset-rotate: 0deg; offset-anchor: 0 0"
  ></div>
</div>
<div class="port" data-scroll>
  <div
    class="box"
    style="offset-path: ray(90deg closest-side); offset-distance: 400px; offset-rotate: 0deg; offset-anchor: 0 0"
  ></div>
</div>
<div class="port" data-scroll>
  <div
    class="box"
    style="offset-path: inset(0 round 10px); offset-distance: 60%; offset-anchor: 0 0"
  ></div>
</div>
<div class="port" data-scroll>
  <div
    class="box"
    style="offset-path: circle(200px at 0 0); offset-distance: 10%; offset-rotate: 0deg"
  ></div>
</div>
<div class="port" data-scroll>
  <div
    class="box"
    style="margin-left: 20px; offset-path: path('M0 0 L300 250'); offset-distance: 100%; offset-rotate: 0deg"
  ></div>
</div>
<div class="far"></div>

<style>
  .port {
    width: 150px;
    height: 100px;
    overflow: auto;
    margin-bottom: 8px;
    border: 2px solid;
  }

  .relative {
    position: relative;
  }

  .outer {
    position: relative;
  }

  .abs {
    position: absolute;
    width: 40px;
    height: 30px;
    background: teal;
  }

  .box {
    width: 60px;
    height: 40px;
    background: tomato;
  }

  .clip {
    width: 100px;
    height: 60px;
  }

  .big {
    width: 500px;
    height: 400px;
  }

  .fixed {
    position: fixed;
    left: 600px;
    top: 900px;
    width: 30px;
    height: 30px;
  }

  .far {
    position: absolute;
    left: 50px;
    top: 4000px;
    width: 1200px;
    height: 20px;
  }
</style>
