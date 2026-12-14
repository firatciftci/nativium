import L from "leaflet";
import type { Route } from "#probe";
import "leaflet/dist/leaflet.css";

const route: Route = async (root, probe) => {
  const container = document.createElement("div");
  container.style.cssText = "width: 300px; height: 200px;";
  root.append(container);
  const map = L.map(container, {
    zoomAnimation: true,
    fadeAnimation: false,
  }).setView([0, 0], 2);
  const Tiles = L.GridLayer.extend({
    createTile(coords: L.Coords) {
      const tile = document.createElement("canvas");
      tile.width = 256;
      tile.height = 256;
      const context = tile.getContext("2d");
      if (context != null) {
        context.fillStyle =
          (coords.x + coords.y) % 2 === 0 ? "#00ff00" : "#008000";
        context.fillRect(0, 0, 256, 256);
      }
      return tile;
    },
  }) as new () => L.GridLayer;
  new Tiles().addTo(map);
  await probe.waitFor(
    "tiles",
    () => container.querySelectorAll(".leaflet-tile-loaded").length > 0,
  );
  probe.equal("size", [map.getSize().x, map.getSize().y], [300, 200]);
  const circle = L.circleMarker([0, 0], {
    radius: 20,
    color: "#ff0000",
    fillColor: "#ff0000",
    fillOpacity: 1,
  }).addTo(map);
  probe.ok(
    "svg renderer",
    container.querySelector("svg path.leaflet-interactive") != null,
  );
  const marker = L.marker([10, 10]).bindPopup("Hello").addTo(map);
  marker.openPopup();
  probe.equal(
    "popup",
    container.querySelector(".leaflet-popup-content")?.textContent,
    "Hello",
  );
  const point = map.latLngToContainerPoint([0, 0]);
  probe.equal(
    "center point",
    [Math.round(point.x), Math.round(point.y)],
    [150, 100],
  );
  let isClicked = false;
  circle.on("click", () => {
    isClicked = true;
  });
  const path = container.querySelector("svg path.leaflet-interactive");
  path?.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      clientX: container.getBoundingClientRect().left + 150,
      clientY: container.getBoundingClientRect().top + 100,
    }),
  );
  probe.equal("circle click", isClicked, true);
  const zoomed = new Promise<void>((resolve) =>
    map.once("zoomend", () => resolve()),
  );
  map.zoomIn();
  await zoomed;
  probe.equal("zoom", map.getZoom(), 3);
  const moved = new Promise<void>((resolve) =>
    map.once("moveend", () => resolve()),
  );
  map.panBy([100, 0], { animate: false });
  await moved;
  probe.ok("panned", map.getCenter().lng > 0, map.getCenter());
  map.remove();
};

export default route;
