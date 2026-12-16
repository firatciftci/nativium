<svg width="200" height="120">
  <defs>
    <marker id="dot" markerWidth="6" markerHeight="6" refX="3" refY="3">
      <circle cx="3" cy="3" r="3" fill="red" />
    </marker>
    <filter id="flood" color-interpolation-filters="sRGB">
      <feFlood class="flooded" />
      <feComposite in2="SourceGraphic" operator="in" />
    </filter>
  </defs>
  <g class="group">
    <polyline points="10 10 60 30 110 10" class="marked" />
    <path d="M10 60 L110 60" class="ends" />
    <text x="10" y="100" class="ordered">Text</text>
  </g>
  <rect x="130" y="10" width="50" height="50" filter="url(#flood)" />
  <rect x="130" y="70" width="40" height="30" class="crisp" />
</svg>
<svg width="200" height="80">
  <defs>
    <filter id="shadow" x="-50%" y="-50%" width="200%" height="200%">
      <feDropShadow dx="4" dy="4" stdDeviation="0" class="dropped" />
    </filter>
    <filter id="lit">
      <feDiffuseLighting in="SourceGraphic" surfaceScale="2" class="lit">
        <feDistantLight azimuth="45" elevation="60" />
      </feDiffuseLighting>
    </filter>
  </defs>
  <text x="10" y="40" class="outlined">Ab</text>
  <rect
    x="80"
    y="10"
    width="30"
    height="30"
    fill="blue"
    filter="url(#shadow)"
  />
  <rect x="130" y="10" width="40" height="40" fill="gray" filter="url(#lit)" />
  <circle cx="40" cy="60" r="10.3" class="speedy" />
</svg>
<div class="plain"></div>

<style>
  .group {
    marker: url(#dot);
    paint-order: stroke;
    stroke: blue;
    stroke-width: 4px;
    fill: none;
    color-interpolation: linearRGB;
    color-rendering: optimizeQuality;
  }

  .ends {
    marker-start: none;
  }

  .ordered {
    paint-order: markers fill;
    fill: black;
  }

  .flooded {
    flood-color: green;
    flood-opacity: 50%;
  }

  .outlined {
    font-size: 32px;
    paint-order: stroke;
    stroke: orange;
    stroke-width: 6px;
    fill: navy;
  }

  .dropped {
    flood-color: rgb(0 128 0 / 0.5);
    flood-opacity: 0.8;
  }

  .lit {
    lighting-color: tomato;
  }

  .speedy {
    shape-rendering: optimizeSpeed;
  }

  .crisp {
    shape-rendering: crispEdges;
    buffered-rendering: static;
    lighting-color: currentcolor;
  }
</style>
