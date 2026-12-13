<div class="grid">
  <div class="port y" data-scroll>
    {#each ["a", "b", "c", "d", "e"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "d" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port row x" data-scroll>
    {#each ["a", "b", "c", "d", "e"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "c" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port both" data-scroll>
    {#each ["a", "b", "c", "d", "e", "f", "g", "h", "i"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "f" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port ends" data-scroll>
    {#each ["a", "b", "c", "d", "e", "f"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "b" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port padded" data-scroll>
    {#each ["a", "b", "c", "d", "e"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "c" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port stop" data-scroll>
    {#each ["a", "b", "c", "d", "e", "f", "g", "h"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "g" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port large" data-scroll>
    {#each ["a", "b", "c", "d", "e"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "b" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port row rtl" dir="rtl" data-scroll>
    {#each ["a", "b", "c", "d", "e", "f"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "e" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port row inline" data-scroll>
    {#each ["a", "b", "c", "d", "e", "f"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "d" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port proximity" data-scroll>
    {#each ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"] as name (name)}
      <div
        class="item"
        data-name={name}
        data-target={name === "h" ? "" : null}
      ></div>
    {/each}
  </div>
  <div class="port pairs" data-scroll>
    {#each [1, 2, 3, 4] as row (row)}
      <div class="pair">
        {#each ["a", "b"] as side (side)}
          <div
            class="item"
            id={`r${row}${side}`}
            data-name={`r${row}${side}`}
            data-target={row === 3 && side === "a" ? "" : null}
            data-focus={row === 2 && side === "b" ? "" : null}
            data-hash={row === 2 && side === "b" ? "" : null}
            tabindex="0"
          ></div>
        {/each}
      </div>
    {/each}
  </div>
  <div class="port paged" data-scroll>
    {#each [1, 2, 3, 4, 5, 6, 7, 8, 9] as block (block)}
      <div class="block"></div>
    {/each}
  </div>
</div>

<style>
  .grid {
    display: flex;
    flex-wrap: wrap;
    width: 260px;
  }

  .port {
    width: 120px;
    height: 120px;
    margin: 0 10px 0 0;
    overflow: auto;
    border: 2px solid;
  }

  .row {
    display: flex;
  }

  .paged {
    columns: 2;
    column-gap: 10px;
    column-fill: auto;
    scroll-snap-type: x mandatory;
  }

  .paged::column {
    scroll-snap-align: start;
  }

  .paged > .block {
    height: 50px;
    break-inside: avoid;
    background: gray;
  }

  .row > .item {
    flex: none;
  }

  .y {
    scroll-snap-type: y mandatory;
  }

  .y > .item {
    height: 70px;
    scroll-snap-align: start;
  }

  .x {
    scroll-snap-type: x;
  }

  .x > .item {
    width: 90px;
    height: 40px;
    scroll-snap-align: center;
  }

  .both {
    display: grid;
    grid-template-columns: repeat(3, 90px);
    scroll-snap-type: both mandatory;
  }

  .both > .item {
    height: 90px;
    scroll-snap-align: start;
  }

  .ends {
    scroll-snap-type: block mandatory;
  }

  .ends > .item {
    height: 50px;
    scroll-snap-align: end;
  }

  .padded {
    scroll-snap-type: y mandatory;
    scroll-padding: 20px 0 0;
  }

  .padded > .item {
    height: 60px;
    scroll-margin-top: 5px;
    scroll-snap-align: start;
  }

  .stop {
    scroll-snap-type: y mandatory;
  }

  .stop > .item {
    height: 30px;
    scroll-snap-align: start;
  }

  .stop > .item:nth-child(3) {
    scroll-snap-stop: always;
  }

  .large {
    scroll-snap-type: y mandatory;
  }

  .large > .item {
    height: 50px;
    scroll-snap-align: start;
  }

  .large > .item:nth-child(2) {
    height: 300px;
  }

  .rtl {
    scroll-snap-type: x mandatory;
    scroll-padding-inline-start: 15px;
  }

  .rtl > .item {
    width: 70px;
    height: 40px;
    scroll-snap-align: start;
  }

  .inline {
    scroll-snap-type: inline mandatory;
  }

  .inline > .item {
    width: 70px;
    height: 40px;
    scroll-snap-align: none start;
    scroll-margin-inline: 4px 8px;
  }

  .proximity {
    scroll-snap-type: y;
    scroll-padding: 10%;
  }

  .proximity > .item {
    height: 50px;
    scroll-snap-align: start;
  }

  .pairs {
    scroll-snap-type: y mandatory;
  }

  .pair {
    display: flex;
  }

  .pair > .item {
    width: 50px;
    height: 70px;
    scroll-snap-align: start;
  }

  [data-hide] > [data-target] {
    display: none;
  }

  [data-unalign] > [data-target] {
    scroll-snap-align: none;
  }

  [data-plain] {
    scroll-snap-type: none;
  }

  [data-grow] > .item:first-child {
    height: 100px;
    width: 120px;
  }

  .row[data-grow] > .item:first-child,
  .both[data-grow] > .item:first-child {
    height: 40px;
  }
</style>
