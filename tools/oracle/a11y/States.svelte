<button aria-pressed="true">Bold</button>
<button aria-pressed="mixed">Mixed</button>
<button aria-pressed="false">Plain</button>
<button aria-expanded="true" aria-controls="panel" aria-haspopup="menu"
  >Menu</button
>
<div id="panel" role="menu">
  <div role="menuitem">One</div>
  <div role="menuitemcheckbox" aria-checked="true">Two</div>
  <div role="menuitemradio" aria-checked="false">Three</div>
</div>
<div role="checkbox" aria-checked="mixed" tabindex="0">Tri</div>
<div role="switch" aria-checked="true" tabindex="0">Wifi</div>
<div role="tablist">
  <div role="tab" aria-selected="true" tabindex="0">Tab A</div>
  <div role="tab" aria-selected="false" tabindex="-1">Tab B</div>
</div>
<div role="tabpanel" aria-label="Panel A">Content</div>
<div
  role="slider"
  aria-valuenow="20"
  aria-valuemin="0"
  aria-valuemax="50"
  aria-valuetext="Twenty"
  aria-label="Zoom"
  tabindex="0"
></div>
<div role="progressbar" aria-valuenow="70" aria-label="Upload"></div>
<div role="spinbutton" aria-valuenow="3" aria-label="Qty" tabindex="0"></div>
<div
  role="scrollbar"
  aria-controls="panel"
  aria-valuenow="10"
  aria-label="Scroll"
></div>
<div
  role="textbox"
  aria-readonly="true"
  aria-required="true"
  aria-multiline="true"
  aria-label="Notes"
  tabindex="0"
></div>
<div role="group" aria-disabled="true" aria-label="Grouped">
  <button>Inner</button>
</div>
<button aria-disabled="true">Soft disabled</button>
<div aria-busy="true" role="region" aria-label="Feed">Loading</div>
<a href="/now" aria-current="page">Now</a>
<a href="/step" aria-current="step">Step</a>
<div role="status">Saved</div>
<div role="alert">Error</div>
<div role="log" aria-label="Chat">Hi</div>
<div aria-live="assertive" aria-atomic="true">Live</div>
<div role="timer" aria-label="Clock">0:00</div>
<div role="dialog" aria-modal="true" aria-label="Confirm">Sure?</div>
<div role="alertdialog" aria-label="Warning">Careful</div>
<div
  role="listbox"
  aria-multiselectable="true"
  aria-label="Pick"
  aria-orientation="horizontal"
>
  <div role="option" aria-selected="true">A</div>
  <div role="option" aria-selected="false" aria-posinset="5" aria-setsize="9">
    B
  </div>
</div>
<div role="tree" aria-label="Files">
  <div role="treeitem" aria-expanded="false" aria-level="1">Docs</div>
</div>
<div role="combobox" aria-expanded="false" aria-label="City" tabindex="0"></div>
<div role="combobox" aria-expanded="false" aria-label="Fruit" tabindex="0">
  Pear
</div>
<input type="text" list="dl" aria-label="With list" />
<datalist id="dl"><option value="A"></option></datalist>
<details open><summary>More</summary>Inner</details>
<details><summary>Closed</summary></details>
<div draggable="true">Draggable</div>
<div popover="manual" {@attach (node) => node.showPopover()}>Popover text</div>
