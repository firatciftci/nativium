<p class="three">AB CD EF GH IJ KL MN OP QR ST UV WX YZ ab cd</p>
<p class="drop">AB CD EF GH IJ KL MN OP QR ST UV WX YZ ab cd</p>
<p class="raise">AB CD EF GH IJ KL MN OP QR ST UV WX YZ ab cd</p>
<p class="sunk">AB CD EF GH IJ KL MN OP QR ST UV WX YZ ab cd</p>
<p class="deep">AB CD EF GH IJ KL MN OP QR ST UV WX YZ ab cd</p>
<p class="half">AB CD EF GH IJ KL MN OP QR ST UV WX YZ ab cd</p>
<p class="tall">AB CD EF GH IJ KL MN OP QR ST UV WX YZ</p>
<p class="small">AB CD EF GH IJ KL MN OP QR ST UV WX YZ</p>
<p class="boxed">AB CD EF GH IJ KL MN OP QR ST UV WX YZ</p>
<p class="rtl">AB CD EF GH IJ KL MN OP QR ST UV</p>
<p class="three">AB CD</p>
<p>XX YY ZZ WW VV UU TT SS RR</p>
<p class="own">AB CD EF GH IJ KL MN OP QR ST UV WX YZ ab cd</p>
<p class="three">"A" BC DE FG HI JK LM NO PQ RS</p>
<p class="none">AB CD EF</p>
<p class="floated">A BC DE</p>
<p class="three">AB CD</p>
<p class="three">EF GH</p>
<p>after</p>
<p class="three tall">AB CD</p>
<p class="three tall">EF GH</p>
<p class="three">AB CD</p>
<p style="clear: left">cleared text here</p>
<p class="three">AB CD</p>
<p style="clear: right">not cleared</p>
<p class="three" style="width: 60px">A BCDEFG HI</p>

<style>
  p {
    width: 200px;
    margin: 0 0 10px;
  }
  .three::first-letter {
    initial-letter: 3;
  }
  .drop::first-letter {
    initial-letter: 3 drop;
  }
  .raise::first-letter {
    initial-letter: 3 raise;
  }
  .sunk::first-letter {
    initial-letter: 3 2;
  }
  .deep::first-letter {
    initial-letter: 2 4;
  }
  .half::first-letter {
    initial-letter: 2.5;
  }
  .tall {
    line-height: 30px;
  }
  .tall::first-letter {
    initial-letter: 2;
  }
  .small {
    font-size: 10px;
  }
  .small::first-letter {
    initial-letter: 3 2;
  }
  .boxed::first-letter {
    initial-letter: 3;
    padding: 3px;
    margin: 2px 5px;
    background: rgb(255 0 0);
  }
  .rtl {
    direction: rtl;
  }
  .rtl::first-letter {
    initial-letter: 2;
  }
  .own::first-letter {
    initial-letter: 3;
    font-size: 40px;
    line-height: 5px;
  }
  .floated::first-letter {
    float: left;
  }
  .none::first-letter {
    initial-letter: normal;
  }
</style>
