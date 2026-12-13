<div class="row" data-row>
  <div class="s" data-scroll>
    {#each [1, 2, 3, 4, 5] as item (item)}
      <div></div>
    {/each}
  </div>
</div>
<div class="row" data-row>
  <div class="s snap" data-scroll>
    {#each [1, 2, 3, 4, 5] as item (item)}
      <div></div>
    {/each}
  </div>
</div>

<div class="row" data-row>
  <div class="s tabs" data-scroll>
    {#each [1, 2, 3, 4, 5] as item (item)}
      <div></div>
    {/each}
  </div>
</div>

<div class="row" data-row>
  <div class="s" data-scroll>
    {#each [1, 2, 3, 4, 5] as item (item)}
      <div><button data-label={item}>{item}</button></div>
    {/each}
  </div>
</div>

<div class="row" data-row>
  <div class="s cols" data-scroll>
    {#each [1, 2, 3, 4, 5] as item (item)}
      <div><button data-label={item}>{item}</button></div>
    {/each}
  </div>
</div>

<div class="row" data-row>
  <div class="s cols snap" data-scroll>
    {#each [1, 2, 3, 4, 5] as item (item)}
      <div></div>
    {/each}
  </div>
</div>

<style>
  .row {
    display: flex;
    align-items: flex-start;
    height: 60px;
  }

  .s {
    display: flex;
    flex: none;
    width: 200px;
    height: 50px;
    overflow: auto;
    scroll-marker-group: after;
  }

  .s > div {
    flex: none;
    width: 150px;
    height: 50px;
  }

  .snap {
    scroll-snap-type: x mandatory;
  }

  .snap > div {
    scroll-snap-align: center;
  }

  .s::scroll-marker-group {
    display: flex;
    flex: none;
    width: 100px;
    height: 20px;
  }

  .s:not(.cols) > div::scroll-marker {
    content: "";
    flex: none;
    width: 20px;
    height: 20px;
  }

  .s > div::scroll-marker:target-current {
    background: rgb(255 0 0);
  }

  .s > div::scroll-marker:target-before {
    background: rgb(0 128 0);
  }

  .s > div::scroll-marker:target-after {
    background: rgb(0 0 255);
  }

  .s::scroll-button(left),
  .s::scroll-button(right) {
    content: "";
    flex: none;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    appearance: none;
    background: rgb(0 0 0);
  }

  .s::scroll-button(*):disabled {
    background: rgb(200 200 200);
  }

  .s.cols {
    display: block;
    columns: 2;
    column-gap: 0;
    column-fill: auto;
  }

  .cols > div {
    width: auto;
    height: 50px;
  }

  .cols::column {
    scroll-snap-align: start;
  }

  .cols::column::scroll-marker {
    content: "";
    flex: none;
    width: 20px;
    height: 20px;
    background: rgb(0 0 255);
  }

  .cols::column::scroll-marker:target-current {
    background: rgb(255 0 0);
  }

  .tabs {
    scroll-marker-group: after tabs;
  }

  .s > div::scroll-marker:focus,
  .s::scroll-button(*):focus {
    color: rgb(1 2 3);
  }
</style>
