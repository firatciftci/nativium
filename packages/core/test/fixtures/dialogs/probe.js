(async () => {
  const out = [];
  const run = (name, call) => {
    try {
      out.push([name, "ok", call()]);
    } catch (error) {
      out.push([name, "throw", error.name]);
    }
  };
  const shape = (name) => {
    const own = Object.getOwnPropertyDescriptor(window, name);
    return [
      typeof window[name],
      window[name].length,
      window[name].name,
      own != null && own.enumerable,
      own != null && own.writable,
      own != null && own.configurable,
    ];
  };
  out.push(["shape", shape("alert"), shape("confirm"), shape("prompt")]);
  run("alert()", () => alert());
  run("alert(undefined)", () => alert(undefined));
  run("alert(null)", () => alert(null));
  run("alert(1, 2)", () => alert(1, 2));
  run("alert(object)", () => alert({ toString: () => "object" }));
  run("alert(symbol)", () => alert(Symbol("s")));
  run("confirm()", () => confirm());
  run("confirm(undefined)", () => confirm(undefined));
  run("confirm(dismiss)", () => confirm("dismiss"));
  run("confirm(accept)", () => confirm("accept"));
  run("prompt()", () => prompt());
  run("prompt(dismiss)", () => prompt("dismiss", "value"));
  run("prompt(accept)", () => prompt("accept", "value"));
  run("prompt(typed)", () => prompt("typed", "value"));
  run("prompt(undefined default)", () => prompt("accept", undefined));
  run("prompt(null default)", () => prompt("accept", null));
  run("prompt(number default)", () => prompt("accept", 5));
  run("alert.call(null)", () => alert.call(null, "unbound"));
  const order = [];
  setTimeout(() => order.push("timer"), 0);
  const channel = new MessageChannel();
  channel.port1.onmessage = () => order.push("message");
  channel.port2.postMessage(1);
  Promise.resolve().then(() => order.push("microtask"));
  order.push("before");
  alert("order");
  order.push("after");
  await new Promise((resolve) => setTimeout(resolve, 50));
  out.push(["order", [...order.slice(0, 3), order.slice(3).toSorted()]]);
  const frame = document.createElement("iframe");
  frame.srcdoc = "<p>frame</p>";
  document.body.append(frame);
  await new Promise((resolve) =>
    frame.addEventListener("load", resolve, { once: true }),
  );
  run("frame alert", () => frame.contentWindow.alert("frame alert"));
  run("frame confirm", () => frame.contentWindow.confirm("accept"));
  run("frame prompt", () => frame.contentWindow.prompt("accept", "frame"));
  const view = frame.contentWindow;
  const during = [];
  view.addEventListener("pagehide", () => {
    during.push(["pagehide alert", view.alert("pagehide")]);
    during.push(["pagehide confirm", view.confirm("accept")]);
    during.push(["pagehide prompt", view.prompt("accept", "x")]);
  });
  view.addEventListener("visibilitychange", () => {
    during.push(["visibilitychange confirm", view.confirm("accept")]);
  });
  view.addEventListener("unload", () => {
    during.push(["unload confirm", view.confirm("accept")]);
  });
  frame.remove();
  out.push(["during unload", during]);
  run("detached alert", () => view.alert("detached"));
  run("detached confirm", () => view.confirm("accept"));
  run("detached prompt", () => view.prompt("accept"));
  const sandboxed = document.createElement("iframe");
  sandboxed.setAttribute("sandbox", "allow-same-origin");
  sandboxed.srcdoc = "<p>sandboxed</p>";
  document.body.append(sandboxed);
  await new Promise((resolve) =>
    sandboxed.addEventListener("load", resolve, { once: true }),
  );
  run("sandboxed alert", () => sandboxed.contentWindow.alert("sandboxed"));
  run("sandboxed confirm", () => sandboxed.contentWindow.confirm("accept"));
  run("sandboxed prompt", () => sandboxed.contentWindow.prompt("accept"));
  const modals = document.createElement("iframe");
  modals.setAttribute("sandbox", "allow-same-origin allow-modals");
  modals.srcdoc = "<p>modals</p>";
  document.body.append(modals);
  await new Promise((resolve) =>
    modals.addEventListener("load", resolve, { once: true }),
  );
  run("allow-modals confirm", () => modals.contentWindow.confirm("accept"));
  sandboxed.remove();
  modals.remove();
  out.push(["seen", globalThis.__dialogs ?? null]);
  return out;
})();
