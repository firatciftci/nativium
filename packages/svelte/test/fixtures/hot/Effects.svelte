<script lang="ts"></script>

<div class="page">
  <div class="box blur">Blur</div>
  <div class="box sepia"><span>Sepia</span></div>
  <div class="box masked"></div>
  <div class="box clipped"></div>
  <div class="box moved"></div>
  <div class="box blended"></div>
  <div class="box shadowed"></div>
  <div class="box backdrop"></div>
  <div class="box marked"></div>
  <svg class="art" viewBox="0 0 40 40">
    <defs>
      <filter id="hot-soft"><feGaussianBlur stdDeviation="2" /></filter>
      <mask id="hot-half"><rect width="20" height="40" fill="white" /></mask>
    </defs>
    <circle
      cx="20"
      cy="20"
      r="15"
      fill="rgb(200 0 120)"
      filter="url(#hot-soft)"
      mask="url(#hot-half)"
    />
  </svg>
  <p class="decorated">Wavy</p>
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
  .blur {
    filter: blur(3px);
  }
  .sepia {
    filter: sepia(1) drop-shadow(2px 2px 2px rgb(0 0 0));
  }
  .masked {
    mask-image: linear-gradient(black, transparent);
  }
  .clipped {
    clip-path: circle(40%);
  }
  .moved {
    transform: rotate(20deg) scale(0.8);
    opacity: 0.5;
  }
  .blended {
    mix-blend-mode: multiply;
  }
  .shadowed {
    box-shadow: 0 0 8px rgb(255 0 0);
    border-radius: 12px;
  }
  .backdrop {
    backdrop-filter: blur(4px);
  }
  .marked::before {
    content: "";
    display: block;
    width: 10px;
    height: 10px;
    background: rgb(0 200 0);
    filter: blur(2px);
  }
  .art {
    width: 40px;
    height: 40px;
  }
  .decorated {
    text-decoration: wavy underline rgb(255 0 0);
    text-shadow: 1px 1px 2px rgb(0 0 0);
  }
</style>
