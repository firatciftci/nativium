<ul class="position">
  <li>a</li>
  <li>b</li>
  <li>c</li>
  <li>d</li>
  <li>e</li>
</ul>
<p class="siblings">
  <i class="x"></i><i class="x"></i><i class="x"></i><i class="x"></i>
</p>
<div class="children">
  <span class="e"></span><span class="e">t</span><span class="e"></span>
</div>
<div class="relative">
  <div class="h"><b></b></div>
  <div class="h"></div>
  <div class="h"><b></b></div>
</div>
<div class="direction">
  <div dir="auto">abc</div>
  <div dir="auto">עברית</div>
  <bdi>abc</bdi><bdi>עברית</bdi>
</div>
<div class="checks">
  <input type="checkbox" />
  <input
    type="checkbox"
    {@attach (node) => {
      node.checked = true;
    }}
  />
  <input type="checkbox" />
</div>
<div
  class="changed"
  {@attach (node) => {
    void node.offsetHeight;
    node.children[1].classList.add("on");
    node.children[2].setAttribute("data-on", "");
  }}
>
  <s></s><s></s><s></s><s></s>
</div>
<div class="nth">
  <u class="k"></u><u></u><u class="k"></u><u class="k"></u><u class="k"></u>
</div>

<style>
  li {
    height: 10px;
  }

  li:first-child {
    width: 40px;
  }

  li:nth-child(even) {
    height: 14px;
  }

  li:last-child {
    margin-left: 6px;
  }

  li:nth-last-child(2) {
    margin-left: 3px;
  }

  i {
    display: inline-block;
    width: 10px;
    height: 10px;
  }

  .x + .x {
    margin-left: 5px;
  }

  .x ~ .x ~ .x {
    width: 20px;
  }

  .e {
    display: inline-block;
    width: 12px;
    height: 12px;
  }

  .e:empty {
    width: 4px;
  }

  .h {
    height: 6px;
  }

  .h:has(b) {
    height: 16px;
  }

  [dir="auto"],
  bdi {
    display: block;
    width: 100px;
    text-align: start;
  }

  input:checked {
    margin-left: 20px;
  }

  s {
    display: block;
    height: 4px;
  }

  :global(s.on) {
    height: 10px;
  }

  :global(s[data-on]) {
    height: 7px;
  }

  u {
    display: inline-block;
    width: 8px;
    height: 8px;
  }

  u:nth-child(odd of .k) {
    width: 18px;
  }

  u:first-of-type {
    height: 3px;
  }
</style>
