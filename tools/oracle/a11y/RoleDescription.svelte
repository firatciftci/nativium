<svelte:head>
  <title>Role descriptions</title>
</svelte:head>

<button aria-roledescription="attachment">Report.pdf</button>
<div role="region" aria-label="Slides" aria-roledescription="carousel">
  <div role="group" aria-label="1 of 3" aria-roledescription="slide">
    Slide one
  </div>
</div>
<div aria-roledescription="ignored">Generic text</div>
<span aria-roledescription="ignored span">Span text</span>
<section aria-roledescription="unnamed section"><p>Section text</p></section>
<div role="region" aria-roledescription="nameless region">
  <p>Region text</p>
</div>
<form aria-roledescription="nameless form"><p>Form text</p></form>
<a href="#file" aria-roledescription="download">File</a>
<h2 aria-roledescription="chapter">Chapter</h2>
<p aria-roledescription="note">Paragraph</p>
<img alt="Photo" aria-roledescription="portrait" width="10" height="10" />
<div role="button" tabindex="0" aria-roledescription="  ">Blank</div>
<div role="button" tabindex="0" aria-roledescription=" padded ">Padded</div>
<span role="presentation" aria-roledescription="kept">Presentational</span>
