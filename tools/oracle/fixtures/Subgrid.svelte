<div class="page">
  <div class="cards">
    <article class="card">
      <h3>Short</h3>
      <p>One line.</p>
      <footer>Go</footer>
    </article>
    <article class="card">
      <h3>A much longer title that wraps</h3>
      <p>Two lines of body text in this card here.</p>
      <footer>Go</footer>
    </article>
    <article class="card">
      <h3>Mid title</h3>
      <p>Body.</p>
      <footer>A taller footer that wraps</footer>
    </article>
  </div>
  <div class="form">
    <label class="field"><span>Name</span><input /></label>
    <label class="field"><span>A longer label</span><input /></label>
    <label class="field gapped"><span>Email</span><input /></label>
  </div>
  <div class="outer">
    <div class="middle">
      <div class="a">a</div>
      <div class="inner">
        <div class="b">bb</div>
        <div class="c">ccc</div>
      </div>
    </div>
    <div class="d">dddd</div>
  </div>
  <div class="named">
    <div class="sub">
      <div class="first">first</div>
      <div class="second">second</div>
    </div>
  </div>
  <div class="clamped">
    <div class="sub">
      <div class="x">x</div>
      <div class="y">y</div>
      <div class="z">z</div>
    </div>
  </div>
</div>

<style>
  .page {
    font: 15px/20px Ahem;
    width: 360px;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .card {
    display: grid;
    grid-row: span 3;
    grid-template-rows: subgrid;
    margin: 0;
    padding: 4px;
    border: 2px solid;
  }
  .card h3,
  .card p {
    margin: 0;
  }
  .form {
    display: grid;
    grid-template-columns: max-content 1fr;
    column-gap: 12px;
    row-gap: 4px;
    margin-top: 10px;
  }
  .field {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }
  .gapped {
    column-gap: 30px;
  }
  .field input {
    min-width: 0;
  }
  .outer {
    display: grid;
    grid-template-columns: auto 50px auto auto;
    margin-top: 10px;
  }
  .middle {
    display: grid;
    grid-column: 1 / 4;
    grid-template-columns: subgrid;
    padding-left: 5px;
    margin-right: 3px;
  }
  .inner {
    display: grid;
    grid-column: 2 / 4;
    grid-template-columns: subgrid;
  }
  .named {
    display: grid;
    grid-template-columns: [start] 40px [mid] 60px [end] 80px;
    margin-top: 10px;
  }
  .named .sub {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid [one] [two] [three] [four];
  }
  .named .first {
    grid-column: two / four;
  }
  .named .second {
    grid-column: one;
  }
  .clamped {
    display: grid;
    grid-template-columns: 30px 30px 30px 30px;
    margin-top: 10px;
  }
  .clamped .sub {
    display: grid;
    grid-column: 2 / 4;
    grid-template-columns: subgrid;
  }
  .clamped .z {
    grid-column: 2 / 6;
  }
</style>
