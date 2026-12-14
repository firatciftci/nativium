<div class="grid" data-pixels>
  <div class="cell"><div class="box all">clip</div></div>
  <div class="cell"><div class="box autos">clip</div></div>
  <div class="cell"><div class="box spaces">clip</div></div>
  <div class="cell"><div class="box hidden">hidden label</div></div>
  <div class="cell"><div class="box empty"></div></div>
  <div class="cell"><div class="box static">static</div></div>
  <div class="cell"><div class="box auto">auto</div></div>
  <div class="cell">
    <div class="box overflow"><div class="child"></div></div>
  </div>
  <div class="cell">
    <div class="box fixed-child"><div class="pinned"></div></div>
  </div>
  <div class="cell"><div class="box ems">ems</div></div>
  <div class="cell">
    <div class="box lifted"><div class="raised"></div></div>
    <div class="over"></div>
  </div>
  <div class="cell">
    <div class="box lifted"><div class="sunk"></div></div>
  </div>
  <div class="cell">
    <div class="box lifted">
      <div class="nested"><div class="raised"></div></div>
    </div>
    <div class="over"></div>
  </div>
</div>

<style>
  :global(html) {
    background: rgb(255 255 255);
  }
  .grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    font: 16px/1 Ahem;
  }
  .cell {
    position: relative;
    width: 90px;
    height: 70px;
    background: rgb(230 230 230);
  }
  .box {
    position: absolute;
    left: 5px;
    top: 5px;
    width: 70px;
    height: 50px;
    padding: 4px;
    border: 3px solid rgb(0 0 0);
    background: rgb(0 120 255);
    color: rgb(255 200 0);
  }
  .all {
    clip: rect(10px, 60px, 40px, 12px);
  }
  .autos {
    clip: rect(auto, 50px, auto, auto);
  }
  .spaces {
    clip: rect(6px 70px 30px 20px);
  }
  .hidden {
    width: 1px;
    height: 1px;
    padding: 0;
    border: 0;
    margin: -1px;
    overflow: hidden;
    white-space: nowrap;
    clip: rect(0, 0, 0, 0);
  }
  .empty {
    clip: rect(30px, 10px, 10px, 40px);
  }
  .static {
    position: static;
    clip: rect(0, 10px, 10px, 0);
  }
  .auto {
    clip: auto;
  }
  .overflow {
    clip: rect(auto, auto, auto, auto);
  }
  .child {
    width: 120px;
    height: 20px;
    margin-top: 40px;
    background: rgb(0 160 0);
  }
  .fixed-child {
    clip: rect(0, 40px, 40px, 0);
  }
  .pinned {
    position: absolute;
    left: 30px;
    top: 30px;
    width: 40px;
    height: 40px;
    background: rgb(200 0 0);
  }
  .lifted {
    clip: rect(6px, 60px, 44px, 8px);
  }
  .raised {
    position: absolute;
    left: 20px;
    top: 16px;
    width: 60px;
    height: 40px;
    background: rgb(0 160 0);
    z-index: 2;
  }
  .over {
    position: absolute;
    left: 30px;
    top: 26px;
    width: 50px;
    height: 40px;
    background: rgb(200 0 0);
    z-index: 1;
  }
  .sunk {
    position: absolute;
    left: 20px;
    top: 16px;
    width: 60px;
    height: 40px;
    background: rgb(160 0 160);
    z-index: -1;
  }
  .nested {
    position: relative;
    width: 30px;
    height: 20px;
    overflow: hidden;
    background: rgb(255 255 0);
  }
  .ems {
    font-size: 10px;
    clip: rect(1em, 6em, 4em, 2em);
  }
</style>
