<p>A</p>
<div class="s after">
  <div>1</div>
  <div>2</div>
  <div>3</div>
</div>
<p>B</p>
<div class="s before">
  <div>1</div>
  <div>2</div>
  <div>3</div>
</div>
<div class="flex">
  <p>C</p>
  <div class="s before">
    <div>1</div>
    <div>2</div>
  </div>
  <p>D</p>
</div>
<div class="grid">
  <div class="s after">
    <div>1</div>
    <div>2</div>
  </div>
  <p>E</p>
</div>
<div>
  text <div class="s inline after">
    <div>1</div>
    <div>2</div>
  </div>
   more
</div>
<div class="s after tall">
  <div class="block">top</div>
  <div class="inner">
    <p>1</p>
    <p>2</p>
    <p>3</p>
  </div>
  <div class="contents"><div>c</div></div>
  <div class="gone">n</div>
</div>
<div class="wrap">
  <div class="s after placed">
    <div>1</div>
    <div>2</div>
  </div>
</div>
<div class="s after boxed">
  <div>1</div>
  <div>2</div>
  <div>3</div>
</div>
<div class="plain">
  <div>1</div>
</div>
<p>F</p>

<style>
  div,
  p {
    font-size: 10px;
    line-height: 10px;
  }

  p {
    margin: 0;
    height: 10px;
  }

  .s {
    display: flex;
    width: 100px;
    height: 20px;
    overflow: auto;
  }

  .s > div {
    flex: none;
    width: 60px;
    height: 20px;
  }

  .after {
    scroll-marker-group: after;
  }

  .before {
    scroll-marker-group: before links;
  }

  .s > div::scroll-marker {
    content: "x";
    font: 10px/10px Ahem;
  }

  .s > div:nth-child(2)::scroll-marker {
    content: "yy";
  }

  .s::scroll-marker-group {
    font: 10px/10px Ahem;
  }

  .s::scroll-button(*) {
    content: "*";
    font-family: Ahem;
  }

  .s::scroll-button(left) {
    content: "<";
  }

  .s::scroll-button(right) {
    content: ">";
    font-size: 8px;
  }

  .after::scroll-marker-group {
    display: flex;
    gap: 4px;
  }

  .flex {
    display: flex;
  }

  .grid {
    display: grid;
    grid-template-columns: 50px 120px;
  }

  .inline {
    display: inline-flex;
  }

  .tall {
    display: block;
    height: 50px;
  }

  .tall > div {
    width: auto;
    height: auto;
  }

  .inner {
    height: 20px;
    overflow: auto;
  }

  .inner > p::scroll-marker {
    content: "p";
    font: 10px/10px Ahem;
  }

  .contents {
    display: contents;
  }

  .gone {
    display: none;
  }

  .wrap {
    position: relative;
    padding: 6px;
  }

  .placed::scroll-marker-group {
    position: absolute;
    top: 0;
    right: 0;
    width: 40px;
    height: 10px;
  }

  .boxed::scroll-marker-group {
    display: block;
    height: 14px;
    margin: 3px;
    padding: 2px;
    border: 1px solid rgb(0 0 255);
    background: rgb(255 255 0);
  }

  .boxed > div::scroll-marker {
    display: inline-block;
    width: 12px;
    height: 6px;
    background: rgb(0 128 0);
  }

  .boxed > div::scroll-marker:target-current {
    background: rgb(255 0 0);
    color: rgb(0 0 0);
  }

  .plain {
    width: 100px;
    scroll-marker-group: after;
  }

  .plain::scroll-button(*) {
    content: "b";
    font-family: Ahem;
  }

  .plain > div::scroll-marker {
    content: "m";
  }
</style>
