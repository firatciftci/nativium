async (section, variant) => {
  const log = [];
  window.log = log;
  const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));
  const settle = async (element = null, act = null, limit = 5000) => {
    if (element == null) {
      await wait(60);
      return;
    }
    const loaded = new Promise((resolve) => {
      element.addEventListener("load", resolve, { once: true });
    });
    act?.(element);
    await Promise.race([loaded, wait(limit)]);
    await wait(30);
  };
  const REPORT = "try { parent.log.push('WHAT') } catch {}";
  const report = (what) => REPORT.replace("WHAT", what);
  const MARKUP = `<body onload="${report("body onload")}"><p id=p onclick="${report("onclick")}">x</p><script>${report("classic")}</script><script type=module>${report("module")}</script><script src="/script.js"></script>`;
  const results = {};
  const frame = async (attributes, limit = 5000) => {
    const element = document.createElement("iframe");
    for (const [name, value] of Object.entries(attributes))
      element.setAttribute(name, value);
    await settle(element, () => document.body.append(element), limit);
    return element;
  };
  const take = () => log.splice(0).toSorted();
  const inner = (element) => {
    const { contentDocument } = element;
    return contentDocument == null
      ? null
      : contentDocument.URL.split("/").pop();
  };
  const text = (element) =>
    element.contentDocument?.documentElement.textContent ?? null;
  const attempt = (run) => {
    try {
      return String(run());
    } catch (error) {
      return `${error.name}: ${error.message}`;
    }
  };
  const insertScript = (owner, what) => {
    const script = owner.createElement("script");
    script.textContent = report(what);
    owner.body.append(script);
  };

  const SECTIONS = {
    contents: async () => {
      const CONTENTS = {
        srcdoc: { srcdoc: MARKUP },
        blank: { src: "about:blank" },
        none: {},
        src: { src: "/page.html" },
      };
      const SANDBOXES = {
        absent: {},
        empty: { sandbox: "" },
        scripts: { sandbox: "allow-scripts" },
        origin: { sandbox: "allow-same-origin" },
        both: { sandbox: "\tALLOW-SCRIPTS\n allow-same-origin " },
      };
      for (const [content, source] of Object.entries(CONTENTS))
        for (const [flags, sandbox] of Object.entries(SANDBOXES)) {
          const element = await frame({ ...source, ...sandbox });
          const owner = element.contentDocument;
          if (owner != null) {
            insertScript(owner, "inserted");
            owner.getElementById("p")?.click();
          }
          await settle();
          results[`${content} ${flags}`] = [
            inner(element),
            attempt(() => element.contentWindow.document != null),
            take(),
          ];
          element.remove();
        }
    },
    "later flags": async () => {
      const element = await frame({
        srcdoc: MARKUP,
        sandbox: "allow-same-origin",
      });
      const owner = element.contentDocument;
      const p = owner.getElementById("p");
      take();
      p.addEventListener("click", () => log.push("listener"));
      owner.body.onclick = () => log.push("property");
      p.click();
      results["handlers without scripts"] = [p.onclick, take()];
      owner.open();
      owner.write(MARKUP);
      owner.close();
      await settle();
      results["write without scripts"] = take();
      element.setAttribute("sandbox", "allow-same-origin allow-scripts");
      insertScript(element.contentDocument, "after adding the flag");
      await settle();
      results["a flag added later"] = take();
      await settle(element, () => element.contentWindow.location.reload());
      results["a flag added later, then reload"] = [inner(element), take()];
      element.setAttribute("sandbox", "allow-same-origin");
      insertScript(element.contentDocument, "after removing the flag");
      await settle();
      results["a flag removed later"] = take();
      await settle(element, () => {
        element.srcdoc = `${MARKUP} `;
      });
      results["a flag removed later, then srcdoc"] = [inner(element), take()];
      element.remove();
    },
    moments: async () => {
      const reload = {
        reload: (element) => element.contentWindow.location.reload(),
        location: (element) => {
          element.contentWindow.location.href = `${location.origin}/page.html?2`;
        },
        "same src": (element) => {
          element.src = element.getAttribute("src");
        },
        "new src": (element) => {
          element.src = "/page.html?2";
        },
        srcdoc: (element) => {
          element.srcdoc = MARKUP;
        },
        inside: (element) => {
          element.contentWindow.setTimeout(() => {
            element.contentWindow.location.assign(
              `${location.origin}/page.html?3`,
            );
          });
        },
        append: (element) => document.body.append(element),
      };
      for (const [name, navigate] of Object.entries(reload)) {
        const element = await frame({ src: "/page.html" });
        take();
        element.setAttribute("sandbox", "allow-scripts");
        await settle();
        const before = inner(element);
        await settle(element, navigate);
        results[`isolated from ${name}`] = [before, inner(element), take()];
        element.removeAttribute("sandbox");
        await settle();
        const isolated = inner(element);
        element.removeAttribute("srcdoc");
        await settle(element, () => {
          element.src = "/page.html?4";
        });
        results[`released after ${name}`] = [isolated, inner(element), take()];
        element.remove();
      }
    },
    "when flags are read": async () => {
      const element = await frame({});
      take();
      element.setAttribute("sandbox", "");
      await settle(element, () => {
        element.srcdoc = MARKUP;
        element.removeAttribute("sandbox");
      });
      results["flags read when the navigation starts"] = [
        inner(element),
        take(),
      ];
      await settle(element, () => {
        element.srcdoc = MARKUP;
        element.setAttribute("sandbox", "");
      });
      results["flags added after the navigation starts"] = [
        inner(element),
        take(),
      ];
      element.remove();
    },
    nested: async () => {
      const escape = (text) =>
        text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
      const nested = MARKUP.replaceAll("parent.log", "top.log").replace(
        '<script src="/script.js"></script>',
        "",
      );
      for (const [name, outer, own] of [
        ["no scripts", "allow-same-origin", ""],
        [
          "no scripts, asked for",
          "allow-same-origin",
          'sandbox="allow-same-origin allow-scripts"',
        ],
        ["scripts", "allow-same-origin allow-scripts", ""],
        [
          "scripts, own none",
          "allow-same-origin allow-scripts",
          'sandbox="allow-same-origin"',
        ],
        [
          "scripts, own opaque",
          "allow-same-origin allow-scripts",
          'sandbox="allow-scripts"',
        ],
      ]) {
        const element = await frame({
          sandbox: outer,
          srcdoc: `<iframe ${own} srcdoc="${escape(nested)}"></iframe>`,
        });
        await settle();
        const child = element.contentDocument.querySelector("iframe");
        results[`nested ${name}`] = [inner(child), take()];
        element.remove();
      }
    },
    moves: async () => {
      const parent = document.createElement("div");
      document.body.append(parent);
      for (const sandbox of [
        "",
        "allow-same-origin",
        "allow-same-origin allow-scripts",
      ]) {
        const element = await frame({ sandbox, srcdoc: MARKUP });
        take();
        element.setAttribute("sandbox", "allow-same-origin allow-scripts");
        parent.moveBefore(element, null);
        await settle();
        const owner = element.contentDocument;
        if (owner != null) insertScript(owner, "after the move");
        await settle();
        results[`moved ${sandbox}`] = [inner(element), take()];
        element.remove();
      }
    },
    forms: async () => {
      const FORM = `<form action="/submitted.html"><button id=b>x</button><input name=a value=1></form><form method=dialog id=d><button id=c>x</button></form>`;
      for (const flags of ["", " allow-forms"])
        for (const [name, submit] of Object.entries({
          submit: (owner) => owner.forms[0].submit(),
          requestSubmit: (owner) => owner.forms[0].requestSubmit(),
          click: (owner) => owner.getElementById("b").click(),
          dialog: (owner) => owner.getElementById("c").click(),
        })) {
          const element = await frame({
            sandbox: `allow-same-origin allow-scripts${flags}`,
            srcdoc: FORM,
          });
          const owner = element.contentDocument;
          for (const type of ["submit", "invalid"])
            owner.addEventListener(type, () => log.push(type), true);
          let result;
          await settle(
            element,
            () => {
              result = attempt(() => submit(owner));
            },
            flags === "" || name === "dialog" ? 300 : 5000,
          );
          results[`form ${name}${flags}`] = [result, inner(element), take()];
          element.remove();
        }
    },
    navigations: async () => {
      const RUN = "allow-same-origin allow-scripts";
      const TOP = {
        "": "",
        top: " allow-top-navigation",
        user: " allow-top-navigation-by-user-activation",
      };
      const NAVIGATIONS = {
        href: "top.location.href = URL",
        whole: "top.location = URL",
        document: "top.document.location = URL",
        assign: "top.location.assign(URL)",
        replace: "top.location.replace(URL)",
        hash: "top.location.hash = 'moved'",
        navigate:
          "top.navigation.navigate(URL).committed.catch((error) => log.push(error.name))",
        link: "document.querySelector('a').click()",
        open: "open(URL, '_top')",
        parent: "open(URL, '_parent')",
        sibling: "top.sibling.contentWindow.location.hash = 'moved'",
        own: "location.hash = 'moved'",
        child:
          "document.querySelector('iframe').contentWindow.location.hash = 'moved'",
        back: "history.back()",
        reload: "top.sibling.contentWindow.location.reload()",
      };
      window.sibling = await frame({ src: "/page.html" });
      take();
      const [flags, given] = Object.entries(TOP)[variant];
      for (const [name, code] of Object.entries(NAVIGATIONS)) {
        history.pushState(null, "", "/#start");
        const url = `${location.origin}/#moved`;
        const element = await frame({
          sandbox: RUN + given,
          srcdoc: `<a href="${url}" target=_top>x</a><iframe></iframe>`,
        });
        history.pushState(null, "", "/#next");
        const script = element.contentDocument.createElement("script");
        script.textContent = `{ const log = top.log; const URL = "${url}"; try { ${code} } catch (error) { log.push(error.name + ": " + error.message.replaceAll(top.location.origin, "")); } }`;
        await settle(
          sibling,
          () => element.contentDocument.body.append(script),
          name === "reload" ? 5000 : 300,
        );
        const child = element.contentDocument.querySelector("iframe");
        results[`${name} ${flags}`] = [
          location.hash,
          sibling.contentWindow.location.hash,
          element.contentWindow.location.hash,
          child.contentWindow.location.hash,
          take(),
        ];
        sibling.contentWindow.location.hash = "";
        element.remove();
      }
      sibling.remove();
    },
    popups: async () => {
      const names = { count: 0 };
      for (const flags of [
        "allow-same-origin",
        "allow-same-origin allow-popups",
        "allow-same-origin allow-popups allow-scripts",
        "allow-same-origin allow-popups allow-popups-to-escape-sandbox",
      ]) {
        const element = await frame({ sandbox: flags, srcdoc: "x" });
        const popup = element.contentWindow.open(
          "about:blank",
          `w${(names.count += 1)}`,
        );
        let result = null;
        if (popup != null) {
          popup.log = log;
          const script = popup.document.createElement("script");
          script.textContent = "log.push('popup')";
          popup.document.body.append(script);
          await settle();
          result = [popup.opener === element.contentWindow, take()];
          popup.close();
        }
        results[`popup ${flags}`] = result;
        element.remove();
      }
    },
    answers: async () => {
      const path = (element) => {
        const { contentDocument } = element;
        return contentDocument == null
          ? null
          : contentDocument.URL.replace(location.origin, "");
      };
      const [name, open] = Object.entries({
        src: (element, to) => {
          element.src = to;
        },
        location: (element, to) => {
          element.contentWindow.location.href = location.origin + to;
        },
        link: (element, to) => {
          const link = element.contentDocument.createElement("a");
          link.href = location.origin + to;
          element.contentDocument.body.append(link);
          link.click();
        },
        get: (element, to) => {
          const form = element.contentDocument.createElement("form");
          form.action = location.origin + to;
          form.innerHTML = "<input name=a value=1>";
          element.contentDocument.body.append(form);
          form.submit();
        },
      })[variant];
      for (const to of [
        "/redirect",
        "/redirect-late",
        "/redirect-own#here",
        "/plain",
        "/plain-line",
        "/json",
        "/problem",
        "/script.js",
        "/style.css",
        "/twice",
        "/twice-text",
        "/quoted-html",
        "/quoted-text",
        "/svg",
        "/xhtml",
        "/untyped",
        "/untyped-text",
        "/untyped-nosniff",
        "/missing",
      ]) {
        const element = await frame({
          src: "/page.html",
          sandbox: "allow-scripts allow-same-origin allow-forms",
        });
        take();
        await settle(element, () => open(element, to));
        results[`${name} ${to}`] = [path(element), text(element), take()];
        element.remove();
      }
    },
    "back to a redirect": async () => {
      const path = (element) =>
        element.contentDocument?.URL.replace(location.origin, "") ?? null;
      const element = await frame({ src: "/redirect-own" });
      take();
      await settle(element, () => {
        element.contentWindow.location.href = `${location.origin}/page.html?2`;
      });
      await settle(element, () => element.contentWindow.history.back());
      results["back to a redirected page"] = [path(element), take()];
      element.remove();
    },
    outside: async () => {
      const WAYS = {
        link: (element, url) => {
          const link = element.contentDocument.createElement("a");
          link.href = url;
          element.contentDocument.body.append(link);
          link.click();
        },
        href: (element, url) => {
          element.contentWindow.location.href = url;
        },
        replace: (element, url) => {
          element.contentWindow.location.replace(url);
        },
        src: (element, url) => {
          element.src = url;
        },
        form: (element, url) => {
          const form = element.contentDocument.createElement("form");
          form.action = url;
          element.contentDocument.body.append(form);
          form.submit();
        },
        post: (element, url) => {
          const form = element.contentDocument.createElement("form");
          form.action = url;
          form.method = "post";
          element.contentDocument.body.append(form);
          form.submit();
        },
      };
      const OUTSIDE = {
        "mailto:a@b.c": Object.keys(WAYS),
        "tel:123": ["link", "href"],
        "custom-app:open": ["link", "href"],
        "/redirect-mailto": ["link", "href", "src"],
        "file:///x": ["link"],
      };
      const sandbox =
        variant === 0
          ? {}
          : { sandbox: "allow-same-origin allow-scripts allow-forms" };
      for (const [to, ways] of Object.entries(OUTSIDE))
        for (const way of ways) {
          const element = await frame({ srcdoc: "<p>kept</p>", ...sandbox });
          const before = element.contentDocument;
          await settle(
            element,
            () => WAYS[way](element, new URL(to, location.href).href),
            to === "file:///x" ? 5000 : 300,
          );
          results[`${way} ${to} ${sandbox.sandbox ?? ""}`] = [
            element.contentDocument === before,
            inner(element),
            text(element),
          ];
          element.remove();
        }
      const element = await frame({ src: "mailto:a@b.c" }, 300);
      results["a frame that starts at mailto:"] = [
        inner(element),
        text(element),
      ];
      element.remove();
    },
  };
  await SECTIONS[section]();
  return JSON.stringify(results);
};
