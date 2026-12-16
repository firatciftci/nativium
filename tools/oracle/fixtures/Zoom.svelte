<script>
  const tall =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAUCAIAAAAlRQuyAAAAEUlEQVR4nGOQszkBRwwjkwMA08daof4m8E4AAAAASUVORK5CYII=";
</script>

<div class="box" style="zoom: 2">two</div>
<div class="box" style="zoom: 150%">
  <p class="box" style="zoom: 0.5">half</p>
</div>
<div style="width: 200px; zoom: 2">
  <p style="width: 50%; height: 4px; background: rgb(30 60 200)"></p>
  <p style="width: 3em; height: 1rem; background: rgb(30 200 60)"></p>
  <p style="width: 10vw; height: 2px; background: rgb(200 30 30)"></p>
</div>
<div class="box" style="zoom: 0">zero</div>
<div class="box" style="zoom: normal; line-height: 12px">normal</div>
<div style="zoom: 3; display: flex; gap: 2px">
  <i style="flex: 1; height: 5px; background: rgb(30 60 200)"></i>
  <i style="width: 7px; height: 5px; outline: 1px solid; box-shadow: 1px 1px"
  ></i>
</div>
<span style="zoom: 2; font-size: 10px">inline</span>
<div style="zoom: 2">
  <img src={tall} alt="" />
  <span style="zoom: 1.5; line-height: 7px; letter-spacing: 1px">ab</span>
</div>
<div class="extra" style="zoom: 2">
  <b style="transform: translate(3px, 4px) rotate(5deg)"></b>
  <b style="position: relative; top: 2px; left: 3px; border-radius: 4px"></b>
  <b style="box-shadow: 1px 2px 3px red; text-shadow: 1px 1px blue"></b>
  <b style="background: linear-gradient(red, blue) 2px 3px / 4px 5px"></b>
  <section
    style="display: grid; grid-template-columns: 10px 1fr; column-gap: 3px"
  >
    <b></b><b></b>
  </section>
  <b style="font-size: 2em; width: 1em; zoom: 0.5"></b>
  <b style="width: 2rem; height: 1in"></b>
  <b style="width: calc(50% + 3px); min-height: max(5px, 1vh)"></b>
</div>
<div style="font: 10px Ahem; line-height: 10px; letter-spacing: 2px">
  <span style="zoom: 2">cd</span>
</div>

<style>
  .box {
    width: 50px;
    height: 20px;
    margin: 3px;
    padding: 2px;
    border: 1px solid rgb(30 60 200);
    font: 10px/1 Ahem;
  }
  i,
  .extra b {
    display: block;
  }
  .extra b {
    width: 6px;
    height: 4px;
    margin: 1px;
    background: rgb(30 60 200);
  }
</style>
