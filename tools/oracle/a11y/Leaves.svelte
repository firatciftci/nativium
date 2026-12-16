<svelte:head>
  <title>Leaf and container controls</title>
</svelte:head>

<div role="tablist" aria-label="Documents">
  <div role="tab" tabindex="0" aria-selected="true">
    Report <button>Close report</button>
  </div>
  <div role="tab" tabindex="-1" aria-selected="false" aria-label="Summary">
    Summary <img alt="draft" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
  </div>
</div>
<div role="checkbox" aria-checked="true" aria-label="Agree" tabindex="0">
  I accept the <a href="#terms">terms</a>
</div>
<div role="switch" aria-checked="false" tabindex="0">
  Wi-Fi <a href="#more">more</a>
</div>
<div role="radio" aria-checked="false" tabindex="0"><b>Bold</b> choice</div>
<div role="listbox" aria-label="Picks">
  <div role="option" aria-selected="false">
    Pick <a href="#details">details</a>
  </div>
  <div role="option" aria-selected="false" aria-label="Lime" tabindex="-1">
    <span>Green</span>
    <img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
  </div>
  <div role="option" aria-selected="true">
    <img alt="Star" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" /> Starred
  </div>
</div>
<div role="menu" aria-label="Actions">
  <div role="menuitem" tabindex="-1">
    <img alt="Pin" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" /> Pin
  </div>
  <div role="menuitem" tabindex="-1">Share <a href="#share">options</a></div>
</div>
<div role="tree" aria-label="Folders">
  <div role="treeitem" tabindex="0" aria-expanded="true">
    Inbox
    <div role="group"><div role="treeitem" tabindex="-1">Unread</div></div>
  </div>
  <div role="treeitem" tabindex="-1" aria-expanded="true">
    Archive
    <div role="group"><div role="treeitem">Old</div></div>
  </div>
</div>
<div tabindex="0">Focusable <a href="#inner">inner link</a> text</div>
<div tabindex="0" aria-label="Card">
  <p>First line</p>
  <p>Second line</p>
</div>
<div contenteditable aria-label="Note">Some <a href="#note">noted</a> text</div>
<h2 aria-label="Labeled heading">Shown <a href="#heading">link</a></h2>
<button>Outer <span tabindex="0">inner</span></button>
