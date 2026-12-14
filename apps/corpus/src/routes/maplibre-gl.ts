import { Map as MapLibre } from "maplibre-gl";
import type { Route } from "#probe";
import "maplibre-gl/dist/maplibre-gl.css";

const route: Route = async (root, probe) => {
  const container = document.createElement("div");
  container.style.cssText = "width: 300px; height: 200px;";
  root.append(container);
  const map = new MapLibre({
    container,
    center: [0, 0],
    zoom: 2,
    pixelRatio: 1,
    attributionControl: false,
    canvasContextAttributes: { preserveDrawingBuffer: true, antialias: false },
    style: {
      version: 8,
      sources: {
        square: {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [-10, -10],
                  [10, -10],
                  [10, 10],
                  [-10, 10],
                  [-10, -10],
                ],
              ],
            },
          },
        },
      },
      layers: [
        {
          id: "background",
          type: "background",
          paint: { "background-color": "#00ff00" },
        },
        {
          id: "square",
          type: "fill",
          source: "square",
          paint: { "fill-color": "#ff0000" },
        },
      ],
    },
  });
  await probe.waitFor(
    "loaded",
    () => map.loaded() && map.areTilesLoaded(),
    30_000,
  );
  const canvas = map.getCanvas();
  probe.equal("canvas size", [canvas.width, canvas.height], [300, 200]);
  probe.color("polygon", canvas, 150, 100, [255, 0, 0]);
  probe.color("background", canvas, 10, 10, [0, 255, 0]);
  const point = map.project([10, 0]);
  probe.observe("project", [Math.round(point.x), Math.round(point.y)]);
  const features = map.queryRenderedFeatures([150, 100], {
    layers: ["square"],
  });
  probe.equal("query features", features.length, 1);
  const clicked: Array<string> = [];
  map.on("click", "square", (event) =>
    clicked.push(event.features?.[0]?.layer.id ?? ""),
  );
  const rect = canvas.getBoundingClientRect();
  const init = {
    clientX: rect.left + 150,
    clientY: rect.top + 100,
    bubbles: true,
    button: 0,
  };
  canvas.dispatchEvent(new MouseEvent("mousedown", init));
  canvas.dispatchEvent(new MouseEvent("mouseup", init));
  canvas.dispatchEvent(new MouseEvent("click", init));
  await probe.waitFor("layer click", () => clicked.length > 0);
  const moved = new Promise<void>((resolve) =>
    map.once("idle", () => resolve()),
  );
  map.jumpTo({ center: [60, 0] });
  await moved;
  probe.color("moved away", canvas, 150, 100, [0, 255, 0]);
  map.remove();
};

export default route;
