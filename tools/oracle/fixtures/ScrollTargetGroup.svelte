<nav class="toc">
  {#each [1, 2, 3, 4] as item (item)}
    <a href="#t{item}">{item}</a>
  {/each}
  <a href="#none">x</a>
</nav>
<div class="s" data-scroll>
  {#each [1, 2, 3, 4] as item (item)}
    <section id="t{item}">{item}</section>
  {/each}
</div>

<style>
  .toc {
    scroll-target-group: auto;
    display: flex;
    gap: 4px;
    font: 10px/10px Ahem;
  }

  a {
    color: rgb(0 0 255);
  }

  a:target-current {
    color: rgb(255 0 0);
  }

  a:target-before {
    color: rgb(0 128 0);
  }

  .s {
    height: 100px;
    overflow: auto;
  }

  section {
    height: 80px;
    font: 10px/10px Ahem;
  }
</style>
