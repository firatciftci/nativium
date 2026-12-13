<div class="box" data-pixels>
  <ul class="inside">
    <li><i></i></li>
    <li class="circle"><i></i></li>
    <li class="square"><i></i></li>
    <li></li>
  </ul>
  <ul>
    <li><i></i></li>
    <li class="circle"><i></i></li>
    <li class="square"><i></i></li>
  </ul>
</div>
<div class="box large nudge" data-pixels>
  <ul class="inside">
    <li><i></i></li>
    <li class="circle"><i></i></li>
    <li class="square"><i></i></li>
  </ul>
  <ul>
    <li><i></i></li>
    <li class="circle"><i></i></li>
    <li class="square"><i></i></li>
  </ul>
</div>
<div class="box nudge" data-pixels>
  <details><summary><i></i></summary></details>
  <details open><summary><i></i></summary></details>
</div>

<style>
  .box {
    width: 120px;
    margin: 6px;
    padding: 2.3px 1.6px;
    font: 16px/20px Ahem;
    color: rgb(30 60 200);
  }

  .large {
    font-size: 23px;
    line-height: 30px;
  }

  .nudge {
    margin-left: 7.4px;
  }

  ul {
    margin: 0;
    padding-left: 40.3px;
  }

  .inside {
    list-style-position: inside;
    padding-left: 0.4px;
  }

  .circle {
    list-style-type: circle;
  }

  .square {
    list-style-type: square;
  }

  i {
    display: inline-block;
    width: 12px;
    height: 10px;
    background: rgb(40 40 40);
  }
</style>
