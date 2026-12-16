<svelte:head>
  <title>ARIA role attributes</title>
</svelte:head>

<div role="banner"><p>Role banner</p></div>
<div role="navigation" aria-label="Role nav"><a href="#nav">Nav</a></div>
<div role="main">
  <div role="complementary" aria-label="Role aside"><p>Aside</p></div>
  <div role="contentinfo"><p>Role footer</p></div>
  <div role="form" aria-label="Role form"><p>Form</p></div>
  <div role="search"><p>Search</p></div>
  <div role="article"><p>Role article</p></div>
  <div role="figure" aria-label="Role figure"><p>Figure</p></div>
  <div role="document" aria-label="Embedded doc"><p>Doc</p></div>
  <div role="directory" aria-label="Contacts">
    <div role="listitem">Ana</div>
    <div role="listitem">Bo</div>
  </div>
  <div role="paragraph">Role paragraph</div>
  <div role="blockquote">Role quote</div>
  <div role="generic">Generic text</div>
  <p>
    <span role="code">x()</span>
    <span role="emphasis">em</span>
    <span role="strong">st</span>
    <span role="deletion">del</span>
    <span role="insertion">ins</span>
    <span role="time">noon</span>
    <span role="mark">marked</span>
    <span role="image" aria-label="Alias image"></span>
    H<span role="subscript">2</span>O x<span role="superscript">2</span>
  </p>
  <div role="table" aria-label="Scores">
    <div role="caption">Score caption</div>
    <div role="rowgroup">
      <div role="row">
        <span role="columnheader">Name</span><span role="columnheader"
          >Score</span
        >
      </div>
    </div>
    <div role="rowgroup">
      <div role="row">
        <span role="rowheader">Ana</span><span role="cell">9</span>
      </div>
    </div>
  </div>
  <table role="grid" aria-label="Grid rows">
    <tbody><tr><td>One</td><td>Two</td></tr></tbody>
  </table>
  <div role="grid" aria-label="Nested rows">
    <div role="rowgroup">
      <div><div role="row"><span role="gridcell">Deep</span></div></div>
    </div>
  </div>
</div>
