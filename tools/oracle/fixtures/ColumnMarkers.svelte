<div class="s">
  {#each [1, 2, 3, 4, 5, 6, 7] as item (item)}
    <div>{item}</div>
  {/each}
</div>
<div class="s before mixed">
  {#each [1, 2, 3, 4, 5] as item (item)}
    <div>{item}</div>
  {/each}
</div>
<div class="s wide">
  {#each [1, 2, 3, 4, 5, 6, 7, 8, 9] as item (item)}
    <div>{item}</div>
  {/each}
</div>
<div class="flat">
  {#each [1, 2, 3] as item (item)}
    <div>{item}</div>
  {/each}
</div>

<style>
  div {
    font-size: 10px;
    line-height: 10px;
  }

  .s,
  .flat {
    width: 200px;
    height: 40px;
    columns: 2;
    column-gap: 10px;
    column-fill: auto;
    overflow: auto;
    scroll-marker-group: after;
    margin-bottom: 10px;
  }

  .s > div,
  .flat > div {
    height: 20px;
  }

  .before {
    scroll-marker-group: before;
  }

  .wide {
    columns: 3;
    padding: 5px 7px;
  }

  .flat {
    overflow: visible;
    scroll-marker-group: none;
  }

  .s::scroll-marker-group,
  .flat::scroll-marker-group {
    display: flex;
    gap: 2px;
    height: 12px;
  }

  .s::column::scroll-marker,
  .flat::column::scroll-marker {
    content: "";
    width: 10px;
    height: 10px;
    background: rgb(0 0 255);
  }

  .s::column::scroll-marker:target-current {
    background: rgb(255 0 0);
  }

  .s::column::scroll-marker:target-after {
    background: rgb(0 128 0);
  }

  .mixed > div::scroll-marker {
    content: "";
    width: 6px;
    height: 6px;
    background: rgb(40 40 40);
  }
</style>
