<script>
  const wide =
    'url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAGCAIAAAB1kpiRAAAAEUlEQVR4nGM4ISeHBzEMXmkATQw88XC6frEAAAAASUVORK5CYII=")';
  const tall =
    'url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAUCAIAAAAlRQuyAAAAEUlEQVR4nGOQszkBRwwjkwMA08daof4m8E4AAAAASUVORK5CYII=")';
  const broken = 'url("data:image/png;base64,AAAA")';
</script>

<div>
  <ul style="list-style-image: {wide}">
    <li>wide</li>
    <li style="list-style-position: inside">inside</li>
  </ul>
  <ol style="list-style: {tall} square">
    <li>tall</li>
    <li style="list-style-type: none">untyped</li>
  </ol>
  <ul style="list-style-image: linear-gradient(rgb(30 200 60), rgb(30 60 200))">
    <li>gradient</li>
    <li style="list-style-position: inside">inside</li>
  </ul>
  <ul style="list-style-image: {broken}">
    <li>fallback</li>
  </ul>
  <ul style="list-style-image: {wide}; font-size: 32px">
    <li>big</li>
  </ul>
  <ul
    style="list-style-image: {wide}; writing-mode: vertical-rl; height: 120px"
  >
    <li>vertical</li>
  </ul>
  <ul style="list-style-image: {wide}">
    <li style="list-style-image: none">plain</li>
  </ul>
  <ul>
    <li class="content">content</li>
  </ul>
  <p class="before">before</p>
</div>

<style>
  div {
    font: 16px/1 Ahem;
  }
  .content::marker {
    content: url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAUCAIAAAAlRQuyAAAAEUlEQVR4nGOQszkBRwwjkwMA08daof4m8E4AAAAASUVORK5CYII=");
  }
  .before::before {
    content: url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAUCAIAAAAlRQuyAAAAEUlEQVR4nGOQszkBRwwjkwMA08daof4m8E4AAAAASUVORK5CYII=");
  }
  ul,
  ol {
    margin: 4px 0;
  }
</style>
