import * as echarts from "echarts";
import type { Route } from "#probe";

const OPTION = {
  animation: false,
  grid: { left: 40, right: 10, top: 10, bottom: 30 },
  xAxis: { type: "category" as const, data: ["Mon", "Tue", "Wed"] },
  yAxis: { type: "value" as const },
  series: [
    {
      type: "bar" as const,
      data: [120, 200, 150],
      itemStyle: { color: "#ff00ff" },
    },
  ],
};

const route: Route = async (root, probe) => {
  const canvasHost = document.createElement("div");
  const svgHost = document.createElement("div");
  root.append(canvasHost, svgHost);
  const chart = echarts.init(canvasHost, null, {
    renderer: "canvas",
    width: 300,
    height: 200,
    devicePixelRatio: 1,
  });
  chart.setOption(OPTION);
  const canvas = canvasHost.querySelector("canvas");
  probe.ok("canvas", canvas != null);
  const [x = 0, y = 0] = chart.convertToPixel({ seriesIndex: 0 }, ["Tue", 100]);
  if (canvas != null)
    probe.color(
      "bar pixel",
      canvas,
      Math.round(x),
      Math.round(y),
      [255, 0, 255],
    );
  const clicked: Array<string> = [];
  chart.on("click", (params) => {
    clicked.push(params.name);
  });
  chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: 1 });
  if (canvas != null) {
    const rect = canvas.getBoundingClientRect();
    const init = {
      clientX: rect.left + x,
      clientY: rect.top + y,
      bubbles: true,
    };
    canvas.dispatchEvent(new MouseEvent("mousedown", init));
    canvas.dispatchEvent(new MouseEvent("mouseup", init));
    canvas.dispatchEvent(new MouseEvent("click", init));
  }
  await probe.waitFor("click event", () => clicked.length > 0);
  probe.equal("clicked", clicked, ["Tue"]);
  const svgChart = echarts.init(svgHost, null, {
    renderer: "svg",
    width: 300,
    height: 200,
  });
  svgChart.setOption(OPTION);
  const paths = [...svgHost.querySelectorAll("path")].filter(
    (path) => path.getAttribute("fill") === "#ff00ff",
  );
  probe.equal("svg bars", paths.length, 3);
  probe.ok(
    "svg text",
    [...svgHost.querySelectorAll("text")].some(
      (text) => text.textContent === "Wed",
    ),
  );
  chart.dispose();
  svgChart.dispose();
};

export default route;
