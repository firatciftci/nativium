<div class="g">
  <div class="probe" data-pixels>
    {#each { length: 9 } as _, index (index)}<b></b>{/each}
  </div>
  <div class="probe thin" data-pixels>
    {#each { length: 9 } as _, index (index)}<b></b>{/each}
  </div>
  <div class="probe nudge" data-pixels>
    {#each { length: 9 } as _, index (index)}<b></b>{/each}
  </div>
  <div class="probe odd" data-pixels>
    {#each { length: 18 } as _, index (index)}<b></b>{/each}
  </div>
  <div class="probe cols" data-pixels>
    <div class="frag">
      {#each { length: 11 } as _, index (index)}<b></b>{/each}
    </div>
  </div>
  <div class="probe lines" data-pixels>
    <span>wide words wrap over several lines here</span>
  </div>
  <div class="probe cols" data-pixels>
    <div class="frag flex">
      {#each { length: 7 } as _, index (index)}<b></b>{/each}
    </div>
  </div>
  <div class="probe cols" data-pixels>
    <table>
      <tbody>
        {#each { length: 5 } as _, index (index)}<tr><td></td><td></td></tr
          >{/each}
      </tbody>
    </table>
  </div>
  <div class="probe cols" data-pixels>
    <table class="collapsed">
      <tbody>
        {#each { length: 5 } as _, index (index)}<tr
            ><td class={{ wide: index === 2 }}></td><td></td></tr
          >{/each}
      </tbody>
    </table>
  </div>
</div>

<style>
  .g {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px;
    align-items: flex-start;
  }

  .probe {
    width: 100px;
    padding: 7px 4px;
    border: 3px solid rgb(30 60 200);
    background: rgb(250 220 220);
  }

  b {
    display: block;
    height: 14px;
    margin-bottom: 2px;
    background: rgb(40 40 40);
  }

  .thin b {
    height: 10.3px;
    margin-bottom: 0.7px;
  }

  .nudge {
    margin-top: 0.4px;
  }

  .odd b {
    height: 5.1px;
    margin-bottom: 1.9px;
  }

  .cols {
    width: 300px;
    columns: 3;
    column-gap: 8px;
    height: 70px;
    padding: 0;
    border: 0;
    background: none;
  }

  .frag {
    padding: 4px;
    border: 3px solid rgb(30 60 200);
    background: rgb(250 220 220);
  }

  .lines {
    font: 16px/22px Ahem;
    color: transparent;
    padding-left: 4.3px;
  }

  .lines span {
    background: rgb(40 40 40);
    border: 3px solid rgb(30 200 60);
  }

  .flex {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .flex b {
    height: 20px;
    margin: 0;
  }

  .cols table {
    width: 80px;
    border-spacing: 3px;
    background: rgb(220 220 220);
  }

  .cols td {
    height: 25px;
    padding: 0;
    background: rgb(200 60 60);
  }

  .cols .collapsed {
    border-collapse: collapse;
    border: 3px solid rgb(30 60 200);
    margin-left: 0.4px;
  }

  .collapsed td {
    border: 1px solid rgb(30 200 60);
  }

  .collapsed .wide {
    border: 4px solid rgb(40 40 40);
  }
</style>
