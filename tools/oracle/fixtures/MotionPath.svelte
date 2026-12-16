<div class="cb">
  <div class="m" style="offset-path: path('M10 10 L110 10 L110 60')"></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: path('M10 10 L110 10 L110 60'); offset-distance: 50%"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: path('M10 10 L110 10 L110 60'); offset-distance: 120px; offset-rotate: 0deg"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: path('M10 10 L110 10 L110 60'); offset-distance: 120px; offset-rotate: reverse 10deg; offset-anchor: 0 0"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: path('M0 0 H50 V50 Z'); offset-distance: -10px"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: path('M0 0 C 40 0 60 60 100 60'); offset-distance: 35%"
  ></div>
</div>
<div class="cb">
  <div class="m" style="offset-path: ray(45deg); offset-distance: 30px"></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: ray(90deg closest-corner at 10px 20px); offset-distance: 100%"
  ></div>
</div>
<div class="cb">
  <div
    class="m shifted"
    style="offset-path: ray(180deg farthest-side contain); offset-position: 50% 50%; offset-distance: 50%"
  ></div>
</div>
<div class="cb">
  <div
    class="m shifted"
    style="offset-path: ray(0deg); offset-position: auto; offset-distance: 10px"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: ray(0deg sides); offset-anchor: 100% 0; offset-distance: 100%"
  ></div>
</div>
<div class="cb">
  <div
    class="m wide"
    style="offset-path: ray(30deg farthest-corner contain); offset-distance: 100%; offset-rotate: 20deg"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: circle(40px at 50% 50%); offset-distance: 25%"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: ellipse(closest-side farthest-side); offset-distance: 10%"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: inset(10px round 5px) content-box; offset-distance: 10%"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: polygon(0 0, 100% 0, 50% 100%); offset-distance: 40%"
  ></div>
</div>
<div class="cb round">
  <div class="m" style="offset-path: padding-box; offset-distance: 30%"></div>
</div>
<div class="cb">
  <div class="m" style="offset: 10px 20px path('m0 0 h10') 5px reverse"></div>
</div>
<div class="cb">
  <div class="m" style="offset: ray(0deg) 10px auto 30deg / 0 0"></div>
</div>
<div class="cb"><div class="m" style="offset: left top"></div></div>
<div class="cb">
  <span class="inline"
    >text <b
      class="m"
      style="display: inline-block; offset-path: ray(60deg); offset-distance: 12px"
    ></b></span
  >
</div>
<div class="cb">
  <div
    class="m"
    style="position: absolute; left: 40px; top: 30px; offset-path: ray(135deg closest-side); offset-distance: 20px; offset-rotate: 0deg"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: url(#motion-line); offset-distance: 10%"
  ></div>
</div>
<div class="cb">
  <div
    class="m"
    style="offset-path: url(#motion-ring); offset-distance: 30%"
  ></div>
</div>
<svg width="1" height="1"
  ><path id="motion-line" d="M0 0 L100 0" /><circle
    id="motion-ring"
    cx="50"
    cy="50"
    r="20"
  /></svg
>

<style>
  .cb {
    position: relative;
    width: 200px;
    height: 100px;
    margin: 10px 20px;
    border: 3px solid;
    padding: 5px;
  }
  .round {
    border-radius: 20px 10px;
  }
  .m {
    width: 20px;
    height: 10px;
    background: red;
  }
  .shifted {
    margin-left: 30px;
    margin-top: 7px;
  }
  .wide {
    width: 40px;
    height: 6px;
  }
</style>
