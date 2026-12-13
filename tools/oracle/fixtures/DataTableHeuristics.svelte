<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>
<table>
  <tbody><tr><td class="gray">a</td><td class="gray">b</td></tr></tbody>
</table>
<table>
  <tbody><tr><td class="faint">a</td><td class="faint">b</td></tr></tbody>
</table>
<table>
  <tbody
    ><tr
      ><td class="gray" style="height: 50px; width: 20px"></td><td class="gray"
        >b</td
      ></tr
    ></tbody
  >
</table>
<table class="tight">
  <tbody
    ><tr
      ><td class="gray" style="height: 50px; width: 20px"></td><td class="gray"
        >b</td
      ></tr
    ></tbody
  >
</table>
<table>
  <tbody>
    {#each { length: 3 } as _, index (index)}<tr
        ><td class="gray">{index}</td></tr
      >{/each}
  </tbody>
</table>
<table>
  <tbody>
    {#each { length: 3 } as _, index (index)}<tr
        ><td class="gray" style="height: 20px"></td></tr
      >{/each}
  </tbody>
</table>
<table>
  <tbody
    ><tr
      ><td style="border-width: 3px">a</td><td style="border-width: 3px">b</td
      ></tr
    ></tbody
  >
</table>
<table>
  <tbody><tr><td style="border: 1px solid">a</td><td>b</td></tr></tbody>
</table>
<table class="gray">
  <tbody><tr><td class="gray">a</td><td class="gray">b</td></tr></tbody>
</table>
<table style="border-collapse: collapse">
  <tbody><tr><td class="gray">a</td><td class="gray">b</td></tr></tbody>
</table>
<table style="border-spacing: 2px 0">
  <tbody><tr><td class="gray">a</td><td class="gray">b</td></tr></tbody>
</table>
<table class="tight zebra">
  <tbody>
    {#each { length: 4 } as _, index (index)}<tr><td>a</td><td>b</td></tr
      >{/each}
  </tbody>
</table>
<table class="tight">
  <tbody>
    {#each { length: 4 } as _, index (index)}<tr
        ><td class:gray={index % 2 === 0}>a</td><td class:gray={index % 2 === 0}
          >b</td
        ></tr
      >{/each}
  </tbody>
</table>
<table class="zebra">
  <tbody>
    {#each { length: 4 } as _, index (index)}<tr
        style:background={index === 2 ? "white" : null}><td>a</td><td>b</td></tr
      >{/each}
  </tbody>
</table>

<style>
  td {
    padding: 0;
  }

  .gray {
    background: rgb(200 200 200);
  }

  .faint {
    background: rgb(200 200 200 / 0.5);
  }

  .tight {
    border-spacing: 0;
  }

  .zebra tr:nth-child(odd) {
    background: rgb(200 200 200);
  }
</style>
