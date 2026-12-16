<script lang="ts">
  let typed = $state("live value");
  const lines = "first\nsecond line\nthird";
</script>

<div class="page">
  <input class="content" value="hello" />
  <input class="content" />
  <input class="content" placeholder="placeholder text" />
  <input class="content" value="x" placeholder="a longer placeholder" />
  <input class="content" bind:value={typed} />
  <input class="content wide" value="min" />
  <input class="content" size="40" value="size" />
  <input class="fixed" value="hello" />
  <input class="content" type="number" value="12345" />
  <textarea class="content">one line</textarea>
  <textarea class="content">{lines}</textarea>
  <textarea class="content"></textarea>
  <textarea class="content" placeholder="hint"></textarea>
  <textarea class="content sized">words that wrap inside a narrow box</textarea>
  <textarea class="content" rows="5" cols="5">rows</textarea>
  <select class="content">
    <option>a</option>
    <option selected>much longer option</option>
  </select>
  <select class="content">
    <option selected>b</option>
    <option>much longer option</option>
  </select>
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
  }

  .content {
    field-sizing: content;
  }

  .wide {
    min-width: 80px;
  }

  .fixed {
    field-sizing: fixed;
  }

  textarea {
    overflow: hidden;
  }

  .sized {
    width: 60px;
  }
</style>
