<div class="fonts">
  <p style="font: 16px / 1.35 Ahem">spaced slash</p>
  <p style="font: 18px/ 2 Ahem">slash after</p>
  <p style="font: 14px /20px Ahem">slash before</p>
  <p style="font: italic 600 15px/calc(10px + 1em) Ahem">calc line</p>
  <p style="font: oblique 12deg 20px Ahem">oblique angle</p>
  <p style="font: 550.5 condensed 13px Ahem">fractional weight</p>
  <p style="font: small-caps bold 17px / normal Ahem">caps</p>
  <p style="font: calc(10px + 4px) / 1.5 Ahem">calc size</p>
  <p
    {@attach (node) =>
      node.setAttribute("style", "font-size: 11px; font: 16px")}
  >
    no family
  </p>
  <p
    {@attach (node) =>
      node.setAttribute("style", "font-size: 11px; font: bold Ahem")}
  >
    no size
  </p>
  <p class="nested"><span>nested</span></p>
  <p class="query">query</p>
</div>

<style>
  .fonts {
    width: 320px;
  }

  .nested {
    font: 15px / 1.6 Ahem;
    font-variant-numeric: tabular-nums;

    & span {
      font-variant-numeric: slashed-zero;
    }
  }

  @media (width >= 100px) {
    .query {
      font: 600 13px / 1.4 Ahem;
      font-variant-numeric: oldstyle-nums;
      font-style: italic;
    }
  }
</style>
