<div
  class="grid"
  {@attach (node) => {
    void node.offsetHeight;
    for (const [index, child] of [...node.children].entries())
      child.style.order = String(3 - index);
  }}
>
  <b>a</b><b>b</b><b>c</b>
</div>
<div
  class="flex"
  {@attach (node) => {
    void node.offsetHeight;
    node.firstElementChild.style.order = "1";
  }}
>
  <b>a</b><b>b</b><b>c</b>
</div>
<div
  class="grid"
  {@attach (node) => {
    void node.offsetHeight;
    node.lastElementChild.style.order = "-1";
    void node.offsetHeight;
    node.lastElementChild.style.order = "";
    node.firstElementChild.style.order = "5";
  }}
>
  <b>a</b><b>b</b><b>c</b>
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(3, 40px);
  }

  .flex {
    display: flex;
  }

  b {
    width: 40px;
    height: 20px;
  }
</style>
