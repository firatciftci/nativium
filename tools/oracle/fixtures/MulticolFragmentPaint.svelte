<div class="m" data-pixels>
  <div class="f">
    {#each { length: 5 } as _, index (index)}<div class="item"></div>{/each}
  </div>
</div>
<div class="m" data-pixels>
  <div class="r">
    <div style="height: 150px"></div>
    <div style="height: 120px"></div>
  </div>
</div>
<div class="m" data-pixels>
  <table class="spaced">
    <tbody>
      {#each { length: 4 } as _, index (index)}<tr><td></td><td></td></tr
        >{/each}
    </tbody>
  </table>
</div>
<div class="m" data-pixels>
  <table class="collapsed">
    <tbody>
      {#each { length: 4 } as _, index (index)}<tr
          ><td class={{ wide: index === 1 }}></td><td></td></tr
        >{/each}
    </tbody>
  </table>
</div>

<style>
  .m {
    columns: 3;
    column-gap: 12px;
    width: 336px;
    height: 100px;
    column-fill: auto;
    margin: 8px;
  }

  .f {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border: 4px solid rgb(0 0 0);
    padding: 4px;
    background: rgb(255 200 0);
  }

  .item {
    height: 30px;
    background: rgb(0 120 200);
  }

  .r {
    display: flex;
    gap: 8px;
    border: 4px solid rgb(120 0 120);
    padding: 4px;
  }

  .r > div {
    width: 30px;
    background: rgb(0 160 80);
    border: 2px solid rgb(0 0 0);
  }

  table {
    width: 90px;
    background: rgb(230 230 230);
  }

  .spaced {
    border-spacing: 4px;
  }

  .spaced td {
    height: 30px;
    background: rgb(200 60 60);
  }

  .collapsed {
    border-collapse: collapse;
    border: 3px solid rgb(30 60 200);
  }

  .collapsed td {
    height: 30px;
    border: 1px solid rgb(30 200 60);
    background: rgb(200 60 60);
  }

  .collapsed .wide {
    border: 5px solid rgb(40 40 40);
  }
</style>
