<div class="m">
  <div class="f">
    {#each { length: 5 } as _, index (index)}<div
        style="height: 30px"
      ></div>{/each}
  </div>
</div>
<div class="m">
  <div class="f">
    <div style="height: 30px"></div>
    <div style="height: 30px"></div>
    <div style="height: 30px; break-inside: avoid"></div>
    <div style="height: 30px; break-before: column"></div>
  </div>
</div>
<div class="m">
  <div class="r">
    <div style="height: 150px"></div>
    <div style="height: 120px"></div>
  </div>
</div>
<div class="m">
  <div style="height: 50px"></div>
  <div class="r">
    <div style="height: 80px"></div>
    <div style="height: 40px"></div>
  </div>
  <div class="r"><div style="height: 20px"></div></div>
</div>
<div class="m">
  <div class="r" style="flex-wrap: wrap; width: 70px">
    <div style="height: 60px"></div>
    <div style="height: 40px"></div>
    <div style="height: 50px"></div>
    <div style="height: 30px"></div>
  </div>
</div>
<div class="m">
  <div class="r">
    <div>a a a a a a a a a a a a a a a a a a a a a a a</div>
    <div style="line-height: 13px">
      b b b b b b b b b b b b b b b b b b b b b b b
    </div>
  </div>
</div>
<div class="m">
  <div class="r">
    <div>a a a a a a a a a a a a a a a a a a a a a a a</div>
    <div style="height: 140px"></div>
  </div>
</div>
<div class="m">
  <div class="g">
    <div style="height: 60px"></div>
    <div style="height: 20px"></div>
    <div style="height: 30px"></div>
    <div style="height: 70px"></div>
  </div>
</div>
<div class="m">
  <div class="g" style="grid-template-rows: 45px 45px 45px">
    {#each { length: 5 } as _, index (index)}<div></div>{/each}
  </div>
</div>
<div class="m">
  <div class="g">
    <div>a a a a a a a a a a a a a a a a a a a a a a a</div>
    <div style="line-height: 15px">
      b b b b b b b b b b b b b b b b b b b b b b b
    </div>
  </div>
</div>
<div class="m">
  <table style="border-spacing: 2px">
    <tbody>
      {#each { length: 4 } as _, index (index)}<tr
          ><td style="height: 30px"></td></tr
        >{/each}
    </tbody>
  </table>
</div>
<div class="m">
  <div style="height: 85px"></div>
  <table style="border-spacing: 2px">
    <tbody>
      <tr><td>1</td></tr>
      <tr><td>2</td></tr>
      <tr><td>3</td></tr>
    </tbody>
  </table>
</div>
<div class="m">
  <table style="border-spacing: 0">
    <tbody>
      <tr>
        <td style="height: 130px; width: 20px"></td>
        <td>a a a a a a a a a a a a a a</td>
      </tr>
    </tbody>
  </table>
</div>
<div class="m">
  <div style="height: 30px"></div>
  <div style="height: 30px; break-after: column"></div>
  <div style="height: 30px"></div>
</div>
<div class="m">
  <div style="height: 80px"></div>
  <div style="height: 30px; break-inside: avoid"></div>
</div>

<style>
  .m {
    columns: 3;
    column-gap: 10px;
    width: 320px;
    height: 100px;
    column-fill: auto;
    font: 10px/10px monospace;
    margin-bottom: 20px;
  }

  .m div,
  td {
    background: rgb(200 200 200);
  }

  td {
    padding: 0;
  }

  .f {
    display: flex;
    flex-direction: column;
    border: 2px solid;
    padding: 3px;
    gap: 4px;
  }

  .r {
    display: flex;
    border: 2px solid;
    padding: 3px;
    gap: 4px;
  }

  .r > div {
    width: 40px;
  }

  .g {
    display: grid;
    grid-template-columns: 40px 40px;
    gap: 4px;
  }
</style>
