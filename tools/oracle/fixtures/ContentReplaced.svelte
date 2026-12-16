<script>
  const tall =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAUCAIAAAAlRQuyAAAAEUlEQVR4nGOQszkBRwwjkwMA08daof4m8E4AAAAASUVORK5CYII=";
</script>

<div class="replaced" style="content: url({tall})">hidden text</div>
<div class="replaced" style="content: url({tall}); width: 30px">hidden</div>
<p>
  before <span class="replaced" style="content: url({tall})">x</span> after
</p>
<div
  class="replaced"
  style="content: url({tall}); height: 10px; display: block"
></div>
<div class="replaced" style="content: url(data:image/png;base64,broken)">
  fallback
</div>

<style>
  .replaced {
    margin: 2px;
    font: 10px/1 Ahem;
  }
</style>
