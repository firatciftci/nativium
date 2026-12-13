<div class="cb">
  <div class="a"></div>
  <div class="t1"></div>
  <div class="t2" style="--k: 50px"></div>
  <div class="t3" style="--k: 250px"></div>
  <div class="t4" style="--k: 250px; --top: 30px"></div>
</div>

<style>
  .cb {
    position: relative;
    width: 300px;
    height: 400px;
  }

  .a {
    anchor-name: --p;
    width: 50px;
    height: 20px;
    margin: 100px 0 0 40px;
  }

  .t1,
  .t2,
  .t3,
  .t4 {
    position: absolute;
    position-anchor: --p;
    width: 10px;
  }

  .t1 {
    position-area: bottom;
    height: 50%;
  }

  .t2,
  .t3,
  .t4 {
    position-area: block-end span-inline-end;
    inset-block: 0 var(--k);
    height: 120px;
    max-height: calc(100% - var(--k));
    position-try-fallbacks: --up;
  }

  .t4 {
    height: 200px;
    position-try-order: most-block-size;
  }

  @position-try --up {
    position-area: block-start span-inline-end;
    inset-block: var(--top, 0px) 0;
    max-height: calc(100% - var(--top, 0px));
  }
</style>
