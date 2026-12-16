<div class="grid" data-pixels>
  <div class="box fixed"></div>
  <div class="box fixed sized"></div>
  <div class="box fixed tiled"></div>
  <div class="box fixed framed"></div>
  <div class="box local" {@attach (node) => (node.scrollTop = 30)}>
    <div class="tall"></div>
  </div>
  <div class="box local framed" {@attach (node) => (node.scrollTop = 25)}>
    <div class="tall"></div>
  </div>
  <div
    class="box local framed"
    style="background-origin: content-box; background-clip: content-box"
    {@attach (node) => (node.scrollTop = 20)}
  >
    <div class="tall"></div>
  </div>
  <div
    class="box local framed"
    style="background-origin: border-box"
    {@attach (node) => (node.scrollTop = 15)}
  >
    <div class="tall"></div>
  </div>
  <div class="box local wide" {@attach (node) => (node.scrollLeft = 30)}>
    <div class="broad"></div>
  </div>
  <div class="box local unscrolled"></div>
  <div class="box mixed"></div>
  <div class="box shorthand"></div>
</div>
<div class="values">
  <div style="background-attachment: fixed, local, scroll, FIXED"></div>
  <div style="background: url(x.png) fixed, red local"></div>
  <div
    style="background-attachment: fixed; background-image: url(a.png), url(b.png)"
  ></div>
  <div style="background-attachment: local"></div>
  <div style="background-attachment: calc(1)"></div>
  <div style="background: fixed scroll"></div>
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(4, 80px);
    gap: 8px;
    padding: 6px;
  }
  .box {
    width: 60px;
    height: 60px;
    scrollbar-width: none;
  }
  .framed {
    border: 6px solid rgb(0 0 0 / 0.25);
    padding: 5px;
  }
  .fixed {
    background: linear-gradient(
        rgb(200 30 30) 0 40px,
        rgb(30 60 200) 40px 90px,
        rgb(30 200 60) 90px
      )
      fixed;
  }
  .sized {
    background-size: 50px 50px;
    background-position: 10px 70px;
    background-repeat: no-repeat;
  }
  .tiled {
    background: repeating-linear-gradient(
        90deg,
        rgb(200 30 30) 0 7px,
        rgb(30 60 200) 7px 13px
      )
      fixed 0 0 / 13px 13px;
  }
  .local {
    overflow: auto;
    background: linear-gradient(
        rgb(200 30 30) 0 40px,
        rgb(30 60 200) 40px 80px,
        rgb(30 200 60) 80px
      )
      local;
  }
  .wide {
    background: linear-gradient(
        90deg,
        rgb(200 30 30) 0 40px,
        rgb(30 60 200) 40px 80px,
        rgb(30 200 60) 80px
      )
      local;
  }
  .tall {
    height: 150px;
  }
  .broad {
    width: 150px;
    height: 1px;
  }
  .unscrolled {
    overflow: visible;
  }
  .mixed {
    background:
      linear-gradient(rgb(240 200 40), rgb(240 200 40)) fixed 0 120px / 100%
        20px no-repeat,
      linear-gradient(rgb(30 60 200), rgb(200 30 30)) scroll;
  }
  .shorthand {
    background: rgb(30 200 60)
      linear-gradient(
        90deg,
        transparent 0 20px,
        rgb(200 30 30) 20px 30px,
        transparent 30px
      )
      fixed;
  }
</style>
