<div class="cb">
  <div class="a1"></div>
  <div class="t t1"></div>
  <div class="t t2"></div>
  <div class="t t3"></div>
  <div class="t t4"></div>
  <div class="t t5"></div>
  <div class="t t6"></div>
  <div class="t t7"></div>
  <div class="t t8"></div>
  <div class="t t9"></div>
  <div class="t t10"></div>
  <div class="wrap">
    <div class="a2"></div>
  </div>
  <div class="t t11"></div>
  <div class="t t12"></div>
  <div class="t t13"></div>
  <div class="t t14"></div>
  <div class="t t15"></div>
  <div class="t t16"></div>
  <div class="t t17"></div>
  <div class="t t18"></div>
  <div class="t t19"></div>
  <div class="t t20"></div>
  <div class="t t21"></div>
  <div class="t t22"></div>
  <div class="t t23"></div>
</div>
<div class="spin"></div>
<div class="t t24"></div>
<div class="t t25"></div>
<div class="scoped">
  <div class="a3"></div>
  <div class="t t26"></div>
</div>
<div class="scoped">
  <div class="a3"></div>
  <div class="t t27"></div>
</div>
<div class="t t28"></div>
<div class="late-target t"></div>
<div class="late"></div>

<style>
  .cb {
    position: relative;
    width: 300px;
    height: 260px;
    margin: 20px;
    padding: 5px 10px;
    border: 3px solid;
  }

  .a1 {
    anchor-name: --a1, --dup;
    width: 60px;
    height: 30px;
    margin: 50px 0 0 100px;
  }

  .wrap {
    margin: 40px 0 0 30px;
    padding: 6px;
    transform: translateX(20px);
  }

  .a2 {
    anchor-name: --a2;
    width: 40px;
    height: 24px;
    transform: rotate(45deg) scale(2);
  }

  .t {
    position: absolute;
    width: 20px;
    height: 10px;
  }

  .t1 {
    position-anchor: --a1;
    top: anchor(bottom);
    left: anchor(right);
  }

  .t2 {
    left: anchor(--a1 left);
    bottom: anchor(--a1 top);
    width: anchor-size(--a1 width);
    height: calc(anchor-size(--a1 height) / 2);
  }

  .t3 {
    right: anchor(--a1 left);
    top: anchor(--a1 center);
    margin-top: -5px;
  }

  .t4 {
    top: anchor(--a1 25%);
    left: calc(anchor(--a1 start) + 7px);
  }

  .t5 {
    position-anchor: --a1;
    position-area: bottom span-right;
  }

  .t6 {
    position-anchor: --a1;
    position-area: top center;
  }

  .t7 {
    position-anchor: --a1;
    position-area: left;
    width: auto;
    height: auto;
  }

  .t8 {
    position-anchor: --a1;
    justify-self: anchor-center;
    top: anchor(bottom);
  }

  .t9 {
    top: anchor(--missing bottom, 7px);
    left: anchor(--missing right, calc(10% + 3px));
  }

  .t10 {
    top: anchor(--missing bottom);
    left: 40px;
  }

  .t11 {
    position-anchor: --a2;
    top: anchor(bottom);
    left: anchor(left);
    width: anchor-size(width);
  }

  .t12 {
    position-anchor: --a1;
    position-area: span-all right;
    width: auto;
  }

  .t13 {
    position-anchor: --a1;
    position-area: block-end inline-start;
  }

  .t14 {
    position-anchor: --a1;
    position-area: center;
  }

  .t15 {
    position-anchor: --a1;
    position-area: y-end x-end;
    width: auto;
    height: auto;
  }

  .t16 {
    position-anchor: --a1;
    position-area: span-top span-left;
    margin: 4px;
  }

  .t17 {
    position-anchor: --a1;
    align-self: anchor-center;
    justify-self: anchor-center;
    top: 0;
    left: 0;
  }

  .t18 {
    position-anchor: --a1;
    position-area: bottom;
    justify-self: start;
    align-self: end;
  }

  .t19 {
    position-anchor: --dup;
    bottom: anchor(top);
    right: anchor(right);
    margin: anchor-size(height) 0 0 0;
  }

  .t20 {
    position-anchor: --a1;
    top: anchor(outside);
    left: anchor(inside);
  }

  .t21 {
    position-anchor: --a1;
    left: anchor(self-end);
    top: anchor(end);
    min-width: anchor-size(block);
    max-height: anchor-size(inline);
  }

  .t22 {
    position-anchor: none;
    top: anchor(bottom, 11px);
  }

  .t23 {
    position-anchor: --late;
    top: anchor(bottom, 13px);
    left: anchor(--late left, 9px);
  }

  .spin {
    anchor-name: --spin;
    width: 50px;
    height: 50px;
    margin-left: 200px;
    transform: rotate(30deg);
  }

  .t24 {
    position: fixed;
    position-anchor: --spin;
    top: anchor(bottom);
    left: anchor(left);
  }

  .t25 {
    position-anchor: --a1;
    position-area: top;
    width: 30px;
  }

  .scoped {
    position: relative;
    anchor-scope: --s;
    height: 40px;
  }

  .a3 {
    anchor-name: --s;
    width: 30px;
    height: 12px;
    margin-left: 50px;
  }

  .t26,
  .t27 {
    position-anchor: --s;
    top: anchor(bottom);
    left: anchor(right);
  }

  .t28 {
    position-anchor: --s;
    top: anchor(bottom, 17px);
  }

  .late-target {
    position-anchor: --late;
    top: anchor(bottom, 3px);
    left: anchor(right, 5px);
  }

  .late {
    position: absolute;
    anchor-name: --late;
    top: 500px;
    left: 100px;
    width: 10px;
    height: 10px;
  }
</style>
