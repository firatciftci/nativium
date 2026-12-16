<p data-pixels class="color">aa bb cc dd ee ff</p>
<p data-pixels class="under">aa bb cc dd ee ff</p>
<p data-pixels class="shadow">aa bb cc dd ee ff</p>
<p data-pixels class="color">
  <span class="blue">aa bb</span> cc <b>dd ee</b> ff
</p>
<p data-pixels class="back">aa bb cc dd ee ff</p>
<div data-pixels class="color"><p>aa bb cc dd</p></div>
<div data-pixels class="back"><p>aa bb cc dd</p></div>
<p data-pixels class="back under center">aa b cc dd ee</p>
<p data-pixels class="color"><span class="mark">aa</span> bb cc</p>

<style>
  p,
  div {
    width: 60px;
    margin: 0 0 4px;
    font-size: 10px;
  }
  .color::first-line {
    color: rgb(255 0 0);
  }
  .under::first-line {
    text-decoration: underline rgb(0 0 255);
  }
  .shadow::first-line {
    text-shadow: 2px 2px rgb(0 160 0);
  }
  .blue {
    color: rgb(0 0 255);
  }
  .center {
    text-align: center;
  }
  .mark {
    background: rgb(200 200 255);
    border-bottom: 2px solid;
  }
  .back::first-line {
    background: rgb(255 200 0);
  }
</style>
