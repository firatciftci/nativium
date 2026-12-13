<div class="box" data-pixels>
  <table>
    <tbody>
      {#each { length: 3 } as _, row (row)}<tr
          >{#each { length: 3 } as _, column (column)}<td
              class={{ wide: row === 1 && column === 1 }}
            ></td>{/each}</tr
        >{/each}
    </tbody>
  </table>
</div>
<div class="box nudge" data-pixels>
  <table class="odd">
    <tbody>
      {#each { length: 3 } as _, row (row)}<tr
          >{#each { length: 2 } as _, column (column)}<td
              class={{ wide: row === column }}
            ></td>{/each}</tr
        >{/each}
    </tbody>
  </table>
</div>

<style>
  .box {
    width: 160px;
    margin: 6px;
    padding: 0.3px 1.7px;
  }

  .nudge {
    margin-left: 6.4px;
    padding-top: 1.1px;
  }

  table {
    border-collapse: collapse;
    border: 3px solid rgb(30 60 200);
    width: 120.5px;
  }

  td {
    height: 17.3px;
    padding: 0;
    border: 1px solid rgb(30 200 60);
    background: rgb(250 220 220);
  }

  .wide {
    border: 4px solid rgb(40 40 40);
  }

  .odd {
    border-width: 5px 1px;
  }

  .odd td {
    border-width: 2px 3px;
  }

  .odd .wide {
    border: 1px solid rgb(200 60 60);
  }
</style>
