import * as d3 from "d3";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const data = [4, 8, 15, 16, 23, 42];
  const width = 300;
  const height = 120;
  const x = d3
    .scaleBand<number>()
    .domain(d3.range(data.length))
    .range([0, width])
    .padding(0.1);
  const y = d3
    .scaleLinear()
    .domain([0, d3.max(data) ?? 0])
    .range([height, 0]);
  const svg = d3
    .select(root)
    .append("svg")
    .attr("width", width)
    .attr("height", height + 20);
  svg
    .selectAll("rect")
    .data(data)
    .join("rect")
    .attr("x", (_, index) => x(index) ?? 0)
    .attr("y", (value) => y(value))
    .attr("width", x.bandwidth())
    .attr("height", (value) => height - y(value))
    .attr("fill", "steelblue");
  svg
    .append("g")
    .attr("transform", `translate(0,${height})`)
    .call(d3.axisBottom(x));
  probe.equal("bars", root.querySelectorAll("rect").length, 6);
  probe.equal(
    "tallest",
    root.querySelectorAll("rect")[5]?.getAttribute("height"),
    "120",
  );
  probe.equal("ticks", root.querySelectorAll(".tick").length, 6);
  const bar = root.querySelector("rect");
  probe.near("bbox width", bar?.getBBox().width ?? 0, x.bandwidth(), 0.01);
  probe.equal("format", d3.format(",.2f")(1234.567), "1,234.57");
  probe.equal(
    "time format",
    d3.utcFormat("%Y-%m-%d")(new Date(Date.UTC(2024, 0, 31))),
    "2024-01-31",
  );
  probe.equal(
    "color",
    d3.interpolateRgb("red", "blue")(0.5),
    "rgb(128, 0, 128)",
  );
  probe.equal(
    "path",
    d3.line()([
      [0, 0],
      [10, 10],
    ]),
    "M0,0L10,10",
  );
  await new Promise<void>((resolve) => {
    d3.select(bar)
      .transition()
      .duration(100)
      .attr("fill", "rgb(255, 0, 0)")
      .on("end", () => resolve());
  });
  probe.equal("transition end", bar?.getAttribute("fill"), "rgb(255, 0, 0)");
  let clicked = -1;
  svg.selectAll<SVGRectElement, number>("rect").on("click", (_, value) => {
    clicked = value;
  });
  root
    .querySelectorAll("rect")[2]
    ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  probe.equal("event datum", clicked, 15);
  const box = svg.node()?.getBoundingClientRect();
  const [px = 0, py = 0] = d3.pointer(
    new MouseEvent("click", {
      clientX: (box?.left ?? 0) + 5,
      clientY: (box?.top ?? 0) + 10,
    }),
    svg.node(),
  );
  probe.near("pointer x", px, 5, 1);
  probe.near("pointer y", py, 10, 1);
};

export default route;
