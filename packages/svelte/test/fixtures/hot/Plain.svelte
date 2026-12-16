<script lang="ts"></script>

<div class="page">
  <div class="box">Blur</div>
  <div class="box"><span>Sepia</span></div>
  <div class="box"></div>
  <div class="box"></div>
  <div class="box"></div>
  <div class="box"></div>
  <div class="box"></div>
  <div class="box"></div>
  <div class="box marked"></div>
  <svg class="art" viewBox="0 0 40 40">
    <circle cx="20" cy="20" r="15" fill="rgb(200 0 120)" />
  </svg>
  <p>Wavy</p>
</div>

<style>
  .page {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px;
    background: rgb(250 240 200);
  }
  .box {
    width: 60px;
    height: 40px;
    background: rgb(0 120 255);
    color: rgb(255 255 255);
  }
  .marked::before {
    content: "";
    display: block;
    width: 10px;
    height: 10px;
    background: rgb(0 200 0);
  }
  .art {
    width: 40px;
    height: 40px;
  }
</style>
