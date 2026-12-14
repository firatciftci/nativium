<div class="box grow">
  <div class="one">a</div>
  <div class="two">b</div>
  <div class="w30">c</div>
</div>
<div class="box shrink">
  <div class="w150 one">a</div>
  <div class="w100 three">b</div>
</div>
<div class="box">
  <div class="w150">a</div>
  <div class="w150">b</div>
</div>
<div class="box justify">
  <div class="w20">a</div>
  <div class="w20">b</div>
  <div class="w20">c</div>
</div>
<div class="box centered">
  <div class="w20 h10">a</div>
  <div class="w20">b</div>
</div>
<div class="box end">
  <div class="w20 h10 self">a</div>
  <div class="w20 h10">b</div>
</div>
<div class="box baseline">
  <div class="padded">a</div>
  <div class="large">b</div>
</div>
<div class="box reverse">
  <div class="w20">a</div>
  <div class="w30">b</div>
</div>
<div class="box reverse end-pack">
  <div class="w20">a</div>
  <div class="w30">b</div>
</div>
<div class="box">
  <div class="w20 later">a</div>
  <div class="w30">b</div>
  <div class="w20 invalid">c</div>
</div>
<div class="box vertical">
  <div class="h10">a</div>
  <div class="one">b</div>
</div>
<div class="box block-axis end-pack">
  <div class="h10">a</div>
  <div class="h10">b</div>
</div>
<div class="box inline-axis centered">
  <div class="w20 auto">a</div>
  <div class="w20">b</div>
</div>
<div class="box">
  <div class="modern">a</div>
  <div class="w20 ordered">b</div>
</div>
<div class="box">
  <div class="w150 one">a</div>
  <div class="w150 basis">b</div>
</div>
<div class="box">
  <div class="w150 one min">a</div>
  <div class="w150">b</div>
</div>
<div class="box">
  <div class="one">aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</div>
  <div>b</div>
</div>
<div class="box">
  <div class="w20">a</div>
  <span>b</span>
  text
</div>
<div class="box gapped">
  <div class="w20">a</div>
  <div class="w20 absolute">b</div>
  <div class="w20 floated">c</div>
</div>
<div dir="rtl" class="box">
  <div class="w20">a</div>
  <div class="w30">b</div>
</div>
<div class="box">
  <div class="w50 raised">a</div>
  <div class="w50 pulled">b</div>
</div>
<p>before <span class="inline-box"><span class="w20">a</span>b</span> after</p>

<style>
  .box {
    display: -webkit-box;
    width: 200px;
    height: 50px;
    margin-bottom: 4px;
  }

  .inline-box {
    display: -webkit-inline-box;
    height: 30px;
  }

  .one {
    -webkit-box-flex: 1;
  }

  .two {
    -webkit-box-flex: 2;
  }

  .three {
    -webkit-box-flex: 3;
  }

  .w20 {
    width: 20px;
  }

  .w30 {
    width: 30px;
  }

  .w50 {
    width: 50px;
  }

  .raised {
    z-index: 1;
    background: rgb(200 0 0);
  }

  .pulled {
    margin-left: -26px;
    background: rgb(0 0 200);
  }

  .w100 {
    width: 100px;
  }

  .w150 {
    width: 150px;
  }

  .h10 {
    height: 10px;
  }

  .justify {
    -webkit-box-pack: justify;
  }

  .centered {
    -webkit-box-pack: center;
    -webkit-box-align: center;
  }

  .end {
    -webkit-box-align: end;
  }

  .self {
    align-self: flex-start;
  }

  .baseline {
    -webkit-box-align: baseline;
  }

  .padded {
    padding-top: 10px;
  }

  .large {
    font-size: 20px;
  }

  .reverse {
    -webkit-box-direction: reverse;
  }

  .end-pack {
    -webkit-box-pack: end;
  }

  .later {
    -webkit-box-ordinal-group: 2;
  }

  .invalid {
    -webkit-box-flex: -1;
    -webkit-box-ordinal-group: 0;
    -webkit-box-pack: bogus;
    -webkit-box-direction: sideways;
  }

  .vertical {
    -webkit-box-orient: vertical;
  }

  .block-axis {
    -webkit-box-orient: block-axis;
  }

  .inline-axis {
    -webkit-box-orient: inline-axis;
  }

  .auto {
    margin: 0 auto;
  }

  .modern {
    flex-grow: 1;
    flex-shrink: 0;
  }

  .ordered {
    order: -1;
  }

  .basis {
    flex: 1;
  }

  .min {
    min-width: 140px;
  }

  .gapped {
    padding: 5px;
    gap: 10px;
  }

  .absolute {
    position: absolute;
  }

  .floated {
    float: left;
  }
</style>
