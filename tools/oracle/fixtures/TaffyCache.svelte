<div
  class="parent"
  {@attach (node) => {
    void node.offsetHeight;
    node.style.display = "flex";
  }}
>
  <div class="child"><div class="inner"></div></div>
</div>
<div
  class="parent"
  {@attach (node) => {
    void node.offsetHeight;
    node.style.display = "grid";
  }}
>
  <div class="child"><div class="inner"></div></div>
</div>
<div
  class="sized"
  {@attach (node) => {
    void node.offsetHeight;
    node.style.height = "auto";
  }}
>
  <div class="column">
    <div class="percent"><div class="filler"></div></div>
  </div>
</div>
<div
  class="row"
  {@attach (node) => {
    void node.offsetHeight;
    node.style.width = "150px";
  }}
>
  <div class="styled"></div>
</div>

<style>
  .parent {
    background: tan;
  }

  .child {
    background: plum;
  }

  .inner {
    margin: 10px 0 12px;
    height: 20px;
    background: teal;
  }

  .sized {
    height: 62px;
  }

  .column {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .percent {
    height: 86%;
    background: tan;
  }

  .filler {
    height: 10px;
  }

  .row {
    display: flex;
    width: 300px;
  }

  .styled {
    width: 58px;
    flex-basis: 110px;
    height: 10px;
    background: tan;
  }
</style>
