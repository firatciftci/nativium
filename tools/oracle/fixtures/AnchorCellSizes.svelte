<div class="cb">
  <div class="a"></div>
  <div class="t1"></div>
  <div class="t2" style="--k: 50px"></div>
  <div class="t3" style="--k: 250px"></div>
  <div class="t4" style="--k: 250px; --top: 30px"></div>
  <div class="b"></div>
  <div class="t5" style="--k: 100px; --top: 30px"></div>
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

  .b {
    anchor-name: --q;
    width: 30px;
    height: 20px;
    margin: 100px 0 0 120px;
  }

  .t5 {
    position: absolute;
    position-anchor: --q;
    position-area: bottom;
    inset-block: 0 var(--k);
    width: 10px;
    height: 100px;
    position-try-fallbacks: --lifted;
  }

  @position-try --lifted {
    position-area: top;
    inset-block: var(--top) 0;
    max-block-size: calc(100% - var(--top));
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
    max-block-size: calc(100% - var(--top, 0px));
  }
</style>
