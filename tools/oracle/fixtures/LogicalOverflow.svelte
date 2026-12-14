<div class="a">horizontal</div>
<div class="a vertical">vertical</div>
<div class="b vertical">vertical</div>
<div class="b sideways">sideways</div>

<style>
  div {
    width: 200px;
    height: 200px;
  }

  .a {
    overflow-inline: hidden;
    overflow-block: scroll;
    overscroll-behavior-inline: contain;
    overscroll-behavior-block: none;
  }

  .b {
    overflow-block: auto;
    overscroll-behavior-inline: none;
  }

  .vertical {
    writing-mode: vertical-rl;
  }

  .sideways {
    writing-mode: sideways-lr;
  }
</style>
