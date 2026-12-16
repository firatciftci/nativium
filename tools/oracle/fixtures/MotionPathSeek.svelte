<div class="cb">
  <div class="m along" data-seek></div>
  <div class="m turn" data-seek></div>
  <div class="m flip" data-seek></div>
  <div class="m bend" data-seek></div>
  <div class="m sweep" data-seek></div>
  <div class="m drift" data-seek></div>
  <div class="m slide" data-seek></div>
</div>

<style>
  .cb {
    position: relative;
    width: 300px;
    height: 200px;
    border: 2px solid;
  }
  .m {
    position: absolute;
    width: 20px;
    height: 10px;
    background: red;
  }
  .along.on {
    offset-path: path("M10 10 L200 10 L200 150");
    animation: along 1s linear;
  }
  .turn.on {
    offset-path: ray(30deg);
    animation: turn 1s linear;
  }
  .flip.on {
    offset-path: circle(60px);
    animation: flip 1s linear;
  }
  .bend.on {
    animation: bend 1s linear;
  }
  .sweep.on {
    offset-distance: 40px;
    animation: sweep 1s linear;
  }
  .drift.on {
    offset-path: ray(90deg);
    offset-distance: 20px;
    animation: drift 1s linear;
  }
  .slide.on {
    offset-path: path("M0 0 H100");
    offset-distance: 20%;
    transition: offset-distance 1s linear;
  }
  @keyframes along {
    to {
      offset-distance: 100%;
    }
  }
  @keyframes turn {
    from {
      offset-distance: 10px;
      offset-rotate: auto 0deg;
    }
    to {
      offset-distance: 70%;
      offset-rotate: auto 90deg;
    }
  }
  @keyframes flip {
    from {
      offset-rotate: 0deg;
      offset-distance: 0%;
    }
    to {
      offset-rotate: reverse;
      offset-distance: 50%;
    }
  }
  @keyframes bend {
    from {
      offset-path: path("M0 0 L100 0 L100 100");
      offset-distance: 60%;
    }
    to {
      offset-path: path("M0 50 L150 0 L50 100");
      offset-distance: 60%;
    }
  }
  @keyframes sweep {
    from {
      offset-path: ray(0deg closest-side);
    }
    to {
      offset-path: ray(180deg closest-side);
    }
  }
  @keyframes drift {
    from {
      offset-position: 10% 20%;
      offset-anchor: 0% 0%;
    }
    to {
      offset-position: 80% 60px;
      offset-anchor: 100% 50%;
    }
  }
</style>
