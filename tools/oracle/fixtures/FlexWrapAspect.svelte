<script>
  const tall =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAUCAIAAAAlRQuyAAAAEUlEQVR4nGOQszkBRwwjkwMA08daof4m8E4AAAAASUVORK5CYII=";
</script>

<div class="wrap">
  <img src={tall} alt="" />
  <i></i>
  <b></b>
</div>
<div class="wrap" style="align-content: stretch">
  <img src={tall} alt="" />
  <i></i>
</div>
<div class="wrap" style="flex-direction: column; width: 60px; height: auto">
  <img src={tall} alt="" />
  <i></i>
</div>

<style>
  .wrap {
    display: flex;
    width: 40px;
    height: 60px;
    margin: 4px;
    flex-wrap: wrap;
    align-content: flex-start;
  }
  i {
    aspect-ratio: 2;
    background: rgb(30 60 200);
  }
  b {
    width: 30px;
    height: 10px;
    background: rgb(30 200 60);
  }
</style>
