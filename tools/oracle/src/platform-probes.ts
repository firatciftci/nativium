export type PlatformTools = {
  edit: (field: HTMLElement, text: string | null) => Promise<void> | void;
  press?: (key: string) => Promise<void> | void;
  strike?: (
    strokes: Array<Array<string>>,
    hold?: number,
  ) => Promise<void> | void;
  chooserText?: (field: HTMLInputElement) => Promise<string> | string;
};

export const platformProbes: Record<string, (tools: PlatformTools) => unknown> =
  {
    async temporalInputs(tools) {
      const host = document.createElement("div");
      document.body.append(host);
      const cases = [
        ["date", "2026-12-10", ""],
        ["date", "", ""],
        ["date", "2026-01-02", ""],
        ["time", "09:30", ""],
        ["time", "21:05:07", ""],
        ["time", "00:30:15.250", ""],
        ["time", "13:45", ""],
        ["time", "", ""],
        ["datetime-local", "2026-12-10T21:30", ""],
        ["datetime-local", "2026-12-10T09:30:45", ""],
        ["datetime-local", "", ""],
        ["month", "2026-05", ""],
        ["month", "", ""],
        ["week", "2026-W05", ""],
        ["week", "", ""],
        ["date", "2026-12-10", "font-size: 20px"],
        ["datetime-local", "2026-12-10T21:30", "font-size: 20px"],
        ["date", "2026-12-10", "padding: 0; border: 0"],
        ["date", "2026-12-10", "appearance: none"],
        ["date", "2026-12-10", "background-color: rgb(255, 236, 179)"],
        ["date", "2026-12-10", "width: 200px"],
        ["time", "09:30", "width: 200px"],
        ["date", "2026-12-10", "border: 2px solid rgb(0, 0, 255)"],
        ["date", "2026-12-10", "appearance: none; color-scheme: dark"],
        ["date", "2026-12-10", "appearance: none; disabled"],
        ["date", "2026-12-10", "display: block"],
        ["date", "2026-12-10", "color-scheme: dark"],
        ["date", "2026-12-10", "disabled"],
      ];
      const styles = [
        "width",
        "min-height",
        "padding",
        "border-top-width",
        "border-top-style",
        "border-top-color",
        "background-color",
        "color",
        "font-family",
        "font-size",
        "display",
        "box-sizing",
        "align-items",
        "overflow-x",
        "appearance",
        "border-top-left-radius",
        "text-align",
      ];
      const out: Array<Record<string, string | null>> = [];
      for (const [type = "", value = "", style = ""] of cases) {
        const input = Object.assign(document.createElement("input"), {
          type,
          value,
          disabled: style.split(";").some((part) => part.trim() === "disabled"),
        });
        input.setAttribute("style", style);
        host.append(input);
        const computed = getComputedStyle(input);
        const row: Record<string, string | null> = {
          type,
          value,
          style,
          text:
            tools.chooserText == null ? null : await tools.chooserText(input),
        };
        for (const name of styles) row[name] = computed.getPropertyValue(name);
        out.push(row);
      }
      host.remove();
      return out;
    },

    formControls() {
      const host = document.createElement("div");
      host.style.font = "16px system-ui";
      document.body.append(host);
      const buttons = [
        "",
        "disabled",
        'type="submit"',
        'type="submit" disabled',
        'type="reset"',
        'type="menu"',
        'type="other"',
        'style="background: rgb(0, 128, 0)"',
        'style="background: rgb(0, 128, 0)" disabled',
        'style="background: none"',
        'style="background-image: none"',
        'style="border: 0"',
        'style="border-radius: 4px"',
        'style="appearance: none"',
        'style="appearance: none" disabled',
        'style="appearance: none" type="submit"',
        'style="padding: 4px 20px"',
        'style="color: rgb(255, 0, 0)"',
        'style="font-size: 20px"',
        'style="height: 60px"',
        'style="height: 10px; width: 120px"',
        'style="width: 120px"',
        'style="min-height: 44px"',
        'style="min-height: 5px"',
        'style="box-shadow: 0 0 0 2px red"',
        'style="accent-color: rgb(255, 0, 0)" type="submit"',
        'style="color-scheme: dark"',
        'style="color-scheme: dark" disabled',
        'style="color-scheme: dark" type="submit"',
        'style="writing-mode: vertical-rl"',
        'style="padding: 0"',
        'style="box-sizing: content-box"',
        'style="min-height: 50%"',
        'style="display: flex"',
        'style="background: rgb(0, 128, 0)" type="submit" disabled',
        'style="color: rgb(255, 0, 0)" type="submit"',
        'style="accent-color: rgb(255, 230, 0)" type="submit"',
      ];
      const switches = [
        "",
        "width: 40px",
        "height: 20px",
        "width: 100px; height: 50px",
        "width: 10px; height: 10px",
        "margin: 5px",
        "padding: 6px",
        "max-width: 40px",
        "font-size: 32px",
        "border: 2px solid red",
        "writing-mode: vertical-rl",
        "appearance: none",
      ];
      const cases = [
        ...buttons.map((attributes) => `<button ${attributes}></button>`),
        ...switches.map(
          (style) => `<input type="checkbox" switch checked style="${style}">`,
        ),
        `<input type="button">`,
        `<input type="submit" value="">`,
        `<input type="reset" value="" disabled>`,
        `<progress></progress>`,
        `<progress value="0.4" style="height: 30px"></progress>`,
        `<progress value="0.4" style="border: 2px solid red"></progress>`,
        `<meter value="0.6"></meter>`,
        `<meter value="0.6" style="width: 150px; font-size: 30px"></meter>`,
      ];
      const styles = [
        "margin",
        "padding",
        "border-top-width",
        "border-top-style",
        "border-top-color",
        "background-color",
        "font-family",
        "font-size",
        "box-sizing",
        "appearance",
        "vertical-align",
      ];
      const out = cases.map((html) => {
        host.innerHTML = html;
        const element = host.firstElementChild as HTMLElement;
        const computed = getComputedStyle(element);
        const { width, height } = element.getBoundingClientRect();
        return {
          html,
          box: [width, height].map((side) => side.toFixed(1)).join(" "),
          "min-height": Number(computed.minHeight.replace("px", "")).toFixed(1),
          ...Object.fromEntries(
            styles.map((name) => [name, computed.getPropertyValue(name)]),
          ),
        };
      });
      host.remove();
      return out;
    },

    selectionDirection() {
      const host = document.createElement("div");
      document.body.append(host);
      const out = ["text", "search", "url", "tel", "password", "textarea"].map(
        (type) => {
          const field =
            type === "textarea"
              ? document.createElement("textarea")
              : Object.assign(document.createElement("input"), { type });
          field.value = "hello world";
          host.append(field);
          const read = (): string => field.selectionDirection ?? "null";
          const row = [type, read()];
          field.setSelectionRange(1, 3);
          row.push(read());
          field.setSelectionRange(1, 3, "none");
          row.push(read());
          field.setSelectionRange(1, 3, "backward");
          row.push(read());
          field.setSelectionRange(1, 3, "sideways" as "none");
          row.push(read());
          field.select();
          row.push(read());
          field.setRangeText("X", 0, 2, "select");
          row.push(read());
          field.focus();
          row.push(read());
          field.setSelectionRange(2, 4);
          row.push(read());
          field.selectionStart = 1;
          row.push(read());
          field.blur();
          return row;
        },
      );
      const number = Object.assign(document.createElement("input"), {
        type: "number",
      });
      host.append(number);
      out.push(["number", number.selectionDirection ?? "null"]);
      host.remove();
      return out;
    },
    validationMessages() {
      const cases: Array<[string, Record<string, string>, string?]> = [
        ["text", { required: "" }],
        ["textarea", { required: "" }],
        ["checkbox", { required: "" }],
        ["radio", { required: "", name: "r" }],
        ["select", { required: "" }],
        ["file", { required: "" }],
        ["email", { required: "" }],
        ["number", { required: "" }],
        ["date", { required: "" }],
        ["email", {}, "nope"],
        ["email", {}, "a@"],
        ["email", {}, "a@b@c"],
        ["email", { multiple: "" }, "a@b.c,x"],
        ["url", {}, "nope"],
        ["text", { pattern: "[0-9]+" }, "abc"],
        ["text", { pattern: "[0-9]+", title: "Digits only" }, "abc"],
        ["text", { pattern: "[0-9]+", title: "" }, "abc"],
        ["url", {}, "http//x"],
        ["email", { multiple: "" }, "a@b.c,,x"],
        ["email", {}, "a b@c.d"],
        ["number", { min: "5" }, "3"],
        ["number", { min: "5.0" }, "3"],
        ["number", { min: "1e1" }, "3"],
        ["number", { min: "5", max: "9" }, "3"],
        ["number", { max: "0.50" }, "3"],
        ["number", { min: "5", max: "1" }, "3"],
        ["number", { min: ".5e-7" }, "-3"],
        ["number", { max: "5" }, "7"],
        ["number", { step: "2" }, "3"],
        ["number", { step: "0.5", min: "0.25" }, "1"],
        ["range", { min: "0", max: "10", step: "3" }, "4"],
        ["number", { min: "0", max: "10", step: "3" }, "10"],
        ["date", { min: "2020-01-05", max: "2020-01-01" }, "2020-01-04"],
        ["month", { min: "2020-05", max: "2020-01" }, "2020-04"],
        ["month", { min: "2020-01", step: "2" }, "2020-04"],
        ["week", { step: "2" }, "2020-W04"],
        ["time", { min: "22:00", max: "02:00" }, "12:00"],
        ["time", { step: "0.25" }, "10:00:00.1"],
        ["datetime-local", { step: "10" }, "2020-01-01T10:00:05"],
        ["date", { min: "2020-01-10" }, "2020-01-05"],
        ["date", { max: "2020-01-10" }, "2020-01-15"],
        ["date", { step: "7" }, "2020-01-04"],
        ["date", { min: "2020-01-10", max: "2020-01-20" }, "2020-01-05"],
        ["date", { min: "2020-01-10", max: "2020-01-20" }, "2020-01-25"],
        ["month", { min: "2020-05" }, "2020-03"],
        ["week", { max: "2020-W10" }, "2020-W15"],
        ["time", { min: "10:00" }, "09:00"],
        ["time", { max: "10:00" }, "11:00"],
        ["time", {}, "10:00:30"],
        ["time", { min: "10:00:00.500" }, "09:00"],
        ["time", { step: "900" }, "10:20"],
        ["datetime-local", { min: "2020-01-01T10:00" }, "2020-01-01T09:00"],
        ["datetime-local", {}, "2020-01-01T10:00:30"],
      ];
      const form = document.createElement("form");
      document.body.append(form);
      const out = cases.map(([type, attributes, value]) => {
        let field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        if (type === "textarea") field = document.createElement("textarea");
        else if (type === "select") {
          field = document.createElement("select");
          field.innerHTML = '<option value="">Pick</option><option>A</option>';
        } else {
          field = document.createElement("input");
          field.type = type;
        }
        for (const [name, text] of Object.entries(attributes))
          field.setAttribute(name, text);
        if (value != null) field.value = value;
        form.append(field);
        const message = field.validationMessage;
        field.remove();
        return [type, JSON.stringify(attributes), value ?? null, message];
      });
      const custom = document.createElement("input");
      form.append(custom);
      custom.setCustomValidity("Custom");
      out.push(["custom", "{}", null, custom.validationMessage]);
      form.remove();
      return out;
    },
    async editedValidity(tools) {
      const cases: Array<
        [string, Record<string, string>, string, string | null]
      > = [
        ["text", { maxlength: "3" }, "abcdef", null],
        ["textarea", { maxlength: "3" }, "abcdef", null],
        ["text", { maxlength: "1" }, "abc", null],
        ["text", { minlength: "5" }, "ab", "c"],
        ["textarea", { minlength: "5" }, "ab", "c"],
        ["number", {}, "", "e"],
        ["number", {}, "1", "e"],
      ];
      const out: Array<unknown> = [];
      for (const [type, attributes, value, text] of cases) {
        const field =
          type === "textarea"
            ? document.createElement("textarea")
            : Object.assign(document.createElement("input"), { type });
        for (const [name, content] of Object.entries(attributes))
          field.setAttribute(name, content);
        field.value = value;
        document.body.append(field);
        field.focus();
        if (type !== "number")
          field.setSelectionRange(value.length, value.length);
        await tools.edit(field, text);
        out.push([
          type,
          JSON.stringify(attributes),
          field.value,
          field.validity.tooLong,
          field.validity.tooShort,
          field.validity.badInput,
          field.validationMessage,
        ]);
        field.blur();
        field.remove();
      }
      return out;
    },
    async keys(tools) {
      if (tools.press == null) return;
      const cases: Array<[string | null, string, string | null]> = [
        ["text", "Enter", null],
        ["button", "Enter", null],
        ["button", " ", null],
        ["check", "Enter", null],
        ["check", " ", null],
        ["first", " ", null],
        ["second", " ", null],
        ["link", "Enter", null],
        ["link", " ", null],
        ["summary", "Enter", null],
        ["summary", " ", null],
        ["plain", " ", null],
        [null, " ", null],
        ["inner", " ", null],
        ["button", " ", "keydown"],
        ["button", " ", "keypress"],
        ["button", " ", "keyup"],
        ["plain", " ", "keypress"],
        ["text", "Enter", "keypress"],
        ["submit", "Enter", null],
        ["plain", "Enter", null],
        ["button", "Enter", "keydown"],
        ["button", "Enter", "keypress"],
        ["button", "Tab", null],
      ];
      const out: Array<unknown> = [];
      for (const [focus, key, cancel] of cases) {
        const root = document.createElement("div");
        root.innerHTML =
          '<form class="form"><input class="text"><button type="button" class="button">B</button><input type="checkbox" class="check"><input type="radio" name="r" class="first"><input type="radio" name="r" class="second" checked><button class="submit">S</button><a href="#top" class="link">L</a><details class="details"><summary class="summary">S</summary>x</details><div class="plain" tabindex="0">P</div></form><div class="box" style="height: 200px; overflow: auto"><div class="inner" tabindex="0" style="height: 1000px">I</div></div><div style="height: 3000px"></div>';
        document.body.append(root);
        const log: Array<Array<unknown>> = [];
        const listen = (event: Event): void => {
          const target = event.target as HTMLElement;
          const pressed = (event as KeyboardEvent).key as string | undefined;
          if (pressed != null && !["Enter", " ", "Tab"].includes(pressed))
            return;
          log.push(
            event instanceof KeyboardEvent
              ? [
                  event.type,
                  pressed,
                  event.code,
                  Reflect.get(event, "keyCode"),
                  Reflect.get(event, "charCode"),
                  target.className,
                ]
              : [
                  event.type,
                  target.className,
                  event.type === "click" ? (event as MouseEvent).detail : null,
                ],
          );
          if (
            event.type === "submit" ||
            (event.type === "click" && target.tagName === "A")
          )
            event.preventDefault();
          if (event.type === cancel) event.preventDefault();
        };
        const types = ["keydown", "keypress", "keyup", "click", "submit"];
        for (const type of [...types, "input", "change"])
          root.addEventListener(type, listen, { capture: true });
        window.scrollTo(0, 0);
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        if (focus != null)
          root.querySelector<HTMLElement>(`.${focus}`)?.focus();
        await tools.press(key);
        const isChecked = (name: string): boolean =>
          root.querySelector<HTMLInputElement>(`.${name}`)?.checked === true;
        out.push([
          focus,
          key,
          cancel,
          log,
          isChecked("check"),
          isChecked("first"),
          isChecked("second"),
          root.querySelector<HTMLDetailsElement>(".details")?.open,
          Math.round((window.scrollY / window.innerHeight) * 40) / 40,
          Math.round(root.querySelector<HTMLElement>(".box")?.scrollTop ?? 0),
          (document.activeElement as HTMLElement | null)?.className ?? null,
        ]);
        root.remove();
        window.scrollTo(0, 0);
      }
      return out;
    },
    async hardwareKeys(tools) {
      if (tools.strike == null) return;
      const STATES = [
        "Shift",
        "Control",
        "Alt",
        "Meta",
        "CapsLock",
        "NumLock",
        "ScrollLock",
        "AltGraph",
        "Fn",
        "Symbol",
        "Accel",
        "OS",
      ];
      const root = document.createElement("div");
      root.innerHTML =
        '<button id="button">B</button><input id="input" value="ab"><textarea id="textarea">ab</textarea><div id="editor" contenteditable="">ab</div><input id="check" type="checkbox"><a id="link" href="#keys">L</a><select id="select"><option>1</option><option>2</option></select><div id="plain" tabindex="0">P</div><div style="height: 3000px"></div>';
      document.body.append(root);
      const log: Array<Array<unknown>> = [];
      let cancel = ["", ""];
      const nameOf = (target: EventTarget | null): string =>
        target instanceof HTMLElement && target.id !== ""
          ? target.id
          : target === document.body
            ? "body"
            : String(target);
      const listen = (event: Event): void => {
        if (event instanceof KeyboardEvent)
          log.push([
            event.type,
            nameOf(event.target),
            event.key,
            event.code,
            Reflect.get(event, "keyCode"),
            Reflect.get(event, "charCode"),
            event.location,
            event.repeat,
            [
              event.ctrlKey ? "c" : "",
              event.shiftKey ? "s" : "",
              event.altKey ? "a" : "",
              event.metaKey ? "m" : "",
            ].join(""),
            STATES.filter((state) => event.getModifierState(state)).join(","),
          ]);
        else if (event instanceof InputEvent)
          log.push([
            event.type,
            nameOf(event.target),
            event.inputType,
            event.data,
          ]);
        else log.push([event.type, nameOf(event.target)]);
        if (event.type === "click" && nameOf(event.target) === "link")
          event.preventDefault();
        const [type, key] = cancel;
        if (
          type === event.type &&
          (key === "" || key === Reflect.get(event, "key"))
        )
          event.preventDefault();
      };
      const types = [
        "keydown",
        "keypress",
        "keyup",
        "beforeinput",
        "input",
        "change",
        "click",
        "focusin",
        "copy",
        "cut",
        "paste",
      ];
      for (const type of types)
        document.addEventListener(type, listen, { capture: true });
      const byId = <T extends HTMLElement>(id: string): T =>
        root.querySelector<T>(`#${id}`)!;
      const focusOn = (target: string): void => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        byId<HTMLInputElement>("input").value = "ab";
        byId<HTMLTextAreaElement>("textarea").value = "ab";
        byId("editor").innerHTML = "ab";
        byId<HTMLInputElement>("check").checked = false;
        byId<HTMLSelectElement>("select").value = "1";
        window.scrollTo(0, 0);
        if (target === "body") return;
        const element = byId(target);
        element.focus();
        if (target === "input" || target === "textarea")
          (element as HTMLInputElement).setSelectionRange(2, 2);
        const text = element.firstChild;
        if (target === "editor" && text != null)
          getSelection()?.collapse(text, 2);
      };
      const locks = async (): Promise<void> => {
        focusOn("body");
        log.length = 0;
        await tools.strike?.([["ShiftLeft"]]);
        const state = String(log[0]?.[9] ?? "");
        for (const lock of ["CapsLock", "NumLock"])
          if (state.includes(lock)) await tools.strike?.([[lock]]);
        log.length = 0;
      };
      await locks();
      const PLAIN = [
        ...Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (letter) => `Key${letter}`),
        ..."0123456789".split("").map((digit) => `Digit${digit}`),
        "Minus",
        "Equal",
        "BracketLeft",
        "BracketRight",
        "Backslash",
        "Semicolon",
        "Quote",
        "Backquote",
        "Comma",
        "Period",
        "Slash",
        "Space",
        "Enter",
        "Backspace",
        "Delete",
        "Insert",
        "Escape",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
        "PageUp",
        "PageDown",
        "F1",
        "F2",
        "F12",
        "Numpad0",
        "Numpad5",
        "NumpadDecimal",
        "NumpadAdd",
        "NumpadSubtract",
        "NumpadMultiply",
        "NumpadDivide",
        "NumpadEnter",
      ];
      const MODIFIER_CODES = [
        "ShiftLeft",
        "ShiftRight",
        "ControlLeft",
        "ControlRight",
        "AltLeft",
        "AltRight",
      ];
      const table: Array<unknown> = [];
      for (const shift of [[], ["ShiftLeft"]]) {
        const codes =
          shift.length === 0 ? [...PLAIN, ...MODIFIER_CODES] : PLAIN;
        focusOn("body");
        log.length = 0;
        await tools.strike(codes.map((code) => [...shift, code]));
        for (const code of codes) {
          const events = log.filter((entry) => entry[3] === code);
          const down = events.find((entry) => entry[0] === "keydown");
          const press = events.find((entry) => entry[0] === "keypress");
          table.push([
            [...shift, code].join("+"),
            down?.[2] ?? null,
            down?.[4] ?? null,
            down?.[6] ?? null,
            press?.[5] ?? null,
            events.map((entry) => entry[0]).join(","),
          ]);
        }
      }
      const cases: Array<[string, Array<Array<string>>, Array<string>]> = [
        ["body", [["ShiftLeft"]], []],
        ["body", [["ControlRight"]], []],
        ["body", [["AltLeft"]], []],
        ["body", [["ControlLeft", "ShiftLeft", "KeyA"]], []],
        ["body", [["CapsLock"], ["KeyA"], ["CapsLock"], ["KeyA"]], []],
        ["body", [["NumLock"], ["Numpad1"], ["NumLock"], ["Numpad1"]], []],
        ["body", [["Tab"]], []],
        ["body", [["ArrowDown"]], []],
        ["body", [["Space"]], []],
        ["body", [["PageDown"]], []],
        ["body", [["End"]], []],
        ["body", [["Enter"]], []],
        ["body", [["Escape"]], []],
        ["input", [["KeyA"]], []],
        ["input", [["ShiftLeft", "KeyB"]], []],
        ["input", [["Backspace"]], []],
        ["input", [["Delete"]], []],
        ["input", [["ArrowLeft"]], []],
        ["input", [["Home"]], []],
        ["input", [["ShiftLeft", "ArrowLeft"]], []],
        ["input", [["Enter"]], []],
        ["input", [["Tab"]], []],
        ["input", [["ShiftLeft", "Tab"]], []],
        ["input", [["Escape"]], []],
        ["input", [["Space"]], []],
        ["input", [["ControlLeft", "KeyA"]], []],
        ["input", [["AltLeft", "KeyA"]], []],
        ["input", [["Numpad1"]], []],
        ["textarea", [["KeyA"]], []],
        ["textarea", [["Enter"]], []],
        ["textarea", [["Tab"]], []],
        ["textarea", [["ArrowUp"]], []],
        ["editor", [["KeyA"]], []],
        ["editor", [["Enter"]], []],
        ["editor", [["ShiftLeft", "Enter"]], []],
        ["editor", [["Backspace"]], []],
        ["editor", [["Tab"]], []],
        ["editor", [["ControlLeft", "KeyB"]], []],
        ["editor", [["ControlLeft", "KeyZ"]], []],
        ["editor", [["ControlLeft", "KeyA"]], []],
        ["button", [["Enter"]], []],
        ["button", [["Space"]], []],
        ["button", [["KeyA"]], []],
        ["button", [["Tab"]], []],
        ["button", [["ArrowDown"]], []],
        ["check", [["Space"]], []],
        ["check", [["Enter"]], []],
        ["link", [["Enter"]], []],
        ["link", [["Space"]], []],
        ["select", [["ArrowDown"]], []],
        ["plain", [["KeyA"]], []],
        ["plain", [["Space"]], []],
        ["plain", [["ShiftLeft", "Tab"]], []],
        ["input", [["KeyA"]], ["keydown", ""]],
        ["input", [["KeyA"]], ["keypress", ""]],
        ["input", [["KeyA"]], ["keyup", ""]],
        ["input", [["Backspace"]], ["keydown", ""]],
        ["input", [["ShiftLeft", "KeyB"]], ["keydown", "Shift"]],
        ["input", [["ControlLeft", "KeyA"]], ["keydown", "a"]],
        ["input", [["Tab"]], ["keydown", "Tab"]],
        ["body", [["Tab"]], ["keydown", "Tab"]],
        ["body", [["Space"]], ["keydown", " "]],
        ["editor", [["Enter"]], ["keydown", "Enter"]],
        ["editor", [["ControlLeft", "KeyB"]], ["keydown", "b"]],
        ["button", [["Space"]], ["keyup", " "]],
        ["select", [["ArrowDown"]], ["keydown", "ArrowDown"]],
      ];
      if (!navigator.userAgent.includes("Android"))
        cases.push(
          ["input", [["MetaLeft", "KeyA"]], []],
          ["editor", [["MetaLeft", "KeyB"]], []],
          ["input", [["MetaLeft", "KeyA"]], ["keydown", "a"]],
        );
      const behavior: Array<unknown> = [];
      for (const [target, strokes, prevent] of cases) {
        focusOn(target);
        log.length = 0;
        cancel = prevent;
        await tools.strike(strokes);
        cancel = ["", ""];
        const input = byId<HTMLInputElement>("input");
        behavior.push([
          target,
          strokes.map((stroke) => stroke.join("+")).join(" "),
          prevent.join(" "),
          log.splice(0),
          nameOf(document.activeElement),
          input.value,
          input.selectionStart,
          input.selectionEnd,
          byId<HTMLTextAreaElement>("textarea").value,
          byId("editor").getHTML(),
          byId<HTMLInputElement>("check").checked,
          byId<HTMLSelectElement>("select").value,
          window.scrollY > 0,
        ]);
      }
      focusOn("body");
      log.length = 0;
      await tools.strike([["ArrowDown"]], 1000);
      const downs = log.filter((entry) => entry[0] === "keydown");
      const held = [
        downs.length > 1,
        [...new Set(downs.map((entry) => entry[7]))],
        log.filter((entry) => entry[0] === "keyup").length,
      ];
      for (const type of types)
        document.removeEventListener(type, listen, { capture: true });
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
      root.remove();
      window.scrollTo(0, 0);
      return { table, behavior, held };
    },
    async contentEditable(tools) {
      const host = document.createElement("div");
      document.body.append(host);
      const states: Array<unknown> = [];
      for (const value of [
        null,
        "",
        "true",
        "false",
        "plaintext-only",
        "TRUE",
        "bogus",
      ]) {
        const element = document.createElement("div");
        if (value != null) element.setAttribute("contenteditable", value);
        const child = document.createElement("span");
        element.append(child);
        host.append(element);
        const style = getComputedStyle(element);
        states.push({
          value,
          contentEditable: element.contentEditable,
          isContentEditable: element.isContentEditable,
          child: child.isContentEditable,
          tabIndex: element.tabIndex,
          spellcheck: element.spellcheck,
          userModify: style.getPropertyValue("-webkit-user-modify"),
          overflowWrap: style.getPropertyValue("overflow-wrap"),
          lineBreak: style.getPropertyValue("-webkit-line-break"),
        });
      }
      host.replaceChildren();
      const editor = document.createElement("div");
      editor.setAttribute("contenteditable", "");
      host.append(editor);
      editor.focus();
      const events: Array<unknown> = [];
      const log = (event: Event): void => {
        const input = event as InputEvent;
        events.push([
          event.type,
          input.inputType,
          input.data,
          input.isComposing,
          event.cancelable,
        ]);
      };
      editor.addEventListener("beforeinput", log);
      editor.addEventListener("input", log);
      const fields = {
        isFocused: document.activeElement === editor,
        inputMode: editor.inputMode,
        enterKeyHint: editor.enterKeyHint,
        autocapitalize: editor.autocapitalize,
      };
      await tools.edit(editor, "ab");
      await tools.edit(editor, null);
      const typed = { html: editor.getHTML(), events: events.splice(0) };
      editor.blur();
      document.designMode = "on";
      const design = {
        mode: document.designMode,
        body: document.body.isContentEditable,
        editor: editor.isContentEditable,
      };
      document.designMode = "off";
      host.remove();
      return { states, fields, typed, design };
    },
    async editingCommands() {
      const editor = document.createElement("div");
      editor.setAttribute("contenteditable", "");
      document.body.append(editor);
      editor.focus();
      const events: Array<unknown> = [];
      const log = (event: Event): void => {
        const input = event as InputEvent;
        events.push([
          event.type,
          input.inputType,
          input.data,
          event.cancelable,
        ]);
      };
      editor.addEventListener("beforeinput", log);
      editor.addEventListener("input", log);
      const legacy: {
        execCommand: (name: string, isUi: boolean, value: string) => boolean;
      } = document;
      const out: Array<unknown> = [];
      for (const [command = "", value = "", markup = ""] of [
        ["insertText", "xy", "hel[]lo"],
        ["insertText", "xy", "he[llo w]orld"],
        ["insertText", " ", "foo[]"],
        ["insertText", "x", "foo[bar<b>baz]qux</b>"],
        ["delete", "", "foo[]bar"],
        ["delete", "", "[]foo"],
        ["delete", "", "<p>foo</p><p>[]bar</p>"],
        ["delete", "", "foo<br>[]bar"],
        ["delete", "", "fo[o<b>b]ar</b>"],
        ["forwardDelete", "", "foo[]bar"],
        ["forwardDelete", "", "foo[]"],
        ["forwardDelete", "", "<p>foo[]</p><p>bar</p>"],
        ["insertLineBreak", "", "foo[]"],
        ["insertLineBreak", "", "[]foo"],
        ["insertLineBreak", "", "<p>foo[]bar</p>"],
        ["insertParagraph", "", "hel[]lo"],
        ["insertParagraph", "", "foo[]"],
        ["insertParagraph", "", "[]foo"],
        ["insertParagraph", "", "<p>foo[]bar</p>"],
        ["insertParagraph", "", "<p>foo[]</p>"],
        ["insertParagraph", "", "<div>fo[o</div><div>b]ar</div>"],
        ["insertHTML", "<i>x</i>", "foo[]bar"],
        ["insertHTML", "x", "foo[bar]baz"],
        ["bold", "", "foo[bar]baz"],
        ["bold", "", "<b>foo[bar]baz</b>"],
        ["bold", "", "<b>[foo]</b>"],
        ["bold", "", "foo[]bar"],
        ["bold", "", "fo[o<i>b]ar</i>"],
        ["italic", "", "foo[bar]baz"],
        ["underline", "", "foo[bar]baz"],
        ["strikethrough", "", "foo[bar]baz"],
        ["subscript", "", "foo[bar]baz"],
        ["superscript", "", "foo[bar]baz"],
        ["createLink", "http://a.test/", "foo[bar]baz"],
        ["unlink", "", '<a href="x">foo[bar]baz</a>'],
        ["insertImage", "http://a.test/i.png", "foo[]bar"],
        ["insertHorizontalRule", "", "foo[]bar"],
        ["transpose", "", "ab[]cd"],
        ["unselect", "", "foo[]bar"],
        ["formatBlock", "h1", "foo[]bar"],
        ["formatBlock", "<p>", "foo[]bar"],
        ["formatBlock", "h2", "<p>foo[]</p><p>bar</p>"],
        ["formatBlock", "p", "<div>a[b</div><div>c]d</div>"],
        ["formatBlock", "blockquote", "foo[]"],
        ["formatBlock", "pre", "<h1>fo[]o</h1>"],
        ["formatBlock", "x", "foo[]"],
        ["formatBlock", "div", "<h1>fo[]o</h1>"],
        ["formatBlock", "h1", "a<br>b[]c<br>d"],
        ["insertOrderedList", "", "foo[]bar"],
        ["insertUnorderedList", "", "<p>a[b</p><p>c]d</p>"],
        ["insertUnorderedList", "", "<ul><li>fo[]o</li></ul>"],
        ["insertOrderedList", "", "<ul><li>a[]</li></ul>"],
        ["insertUnorderedList", "", "a<br>b[]<br>c"],
        [
          "insertUnorderedList",
          "",
          "<ul><li>a</li><li>b[]</li><li>c</li></ul>",
        ],
        ["indent", "", "foo[]"],
        ["indent", "", "<p>foo[]</p>"],
        ["indent", "", "<ul><li>a</li><li>b[]</li></ul>"],
        ["outdent", "", "<blockquote>foo[]</blockquote>"],
        [
          "outdent",
          "",
          '<blockquote style="margin: 0 0 0 40px; border: none; padding: 0px;">foo[]</blockquote>',
        ],
        ["outdent", "", "<ul><li>a</li><ul><li>b[]</li></ul></ul>"],
        ["outdent", "", "<ul><li>a[]</li></ul>"],
        ["outdent", "", "foo[]"],
        ["justifyCenter", "", "foo[]"],
        ["justifyRight", "", "<p>foo[]</p>"],
        ["justifyLeft", "", '<div style="text-align: center;">foo[]</div>'],
        ["justifyFull", "", "<p>a[b</p><p>c]d</p>"],
        ["justifyCenter", "", '<p style="text-align: center;">foo[]</p>'],
        ["foreColor", "red", "foo[bar]baz"],
        ["foreColor", "#00ff00", "foo[bar]baz"],
        ["foreColor", "red", "foo[]baz"],
        ["backColor", "#00f", "foo[bar]baz"],
        ["hiliteColor", "yellow", "foo[bar]baz"],
        ["fontName", "serif", "foo[bar]baz"],
        ["fontSize", "5", "foo[bar]baz"],
        ["fontSize", "7", "foo[bar]baz"],
        ["fontSize", "+1", "foo[bar]baz"],
        ["fontSize", "x", "foo[bar]baz"],
        ["removeFormat", "", "<b>fo[o</b><i>ba]r</i>"],
        ["removeFormat", "", '<span style="color: red">f[o]o</span>'],
        ["removeFormat", "", '<font color="red">f[oo</font>]x'],
        ["removeFormat", "", "f[o]o"],
        ["insertHTML", "<p>x</p>", "foo[]bar"],
        ["insertHTML", "<div>a</div><div>b</div>", "<p>foo[]bar</p>"],
        ["insertHTML", "<h1>x</h1>", "foo[]bar"],
        ["insertHTML", "<p>x</p>", "foo[]"],
        ["insertHTML", "a<p>b</p>c", "foo[]bar"],
        ["bold+insertText", "x", "foo[]bar"],
        ["bold+bold+insertText", "x", "foo[]bar"],
        ["italic+bold+insertText", "x", "<b>foo[]</b>"],
        ["foreColor+insertText", "red", "foo[]bar"],
        ["fontSize+insertText", "5", "foo[]bar"],
        ["bold+insertParagraph", "", "foo[]"],
        ["bold+insertText+insertText", "x", "foo[]bar"],
        ["underline+delete", "", "foo[]bar"],
        ["removeFormat", "", "<b>f[]oo</b>"],
        ["formatBlock", "h1", "<ul><li>a[]</li></ul>"],
        ["insertUnorderedList", "", "<p>a[]</p>"],
        ["justifyCenter", "", "<ul><li>a[]</li></ul>"],
        [
          "indent",
          "",
          '<blockquote style="margin: 0 0 0 40px; border: none; padding: 0px;">foo[]</blockquote>',
        ],
        ["foreColor", "blue", '<font color="#ff0000">foo[bar]baz</font>'],
        ["backColor", "red", "foo[]bar"],
        ["bold+insertParagraph+insertText", "x", "foo[]"],
        ["bold+delete+insertText", "x", "foo[]bar"],
        ["bold+insertText", "x", "<p>foo[]</p>"],
        ["foreColor+insertText", "rgba(255, 0, 0, 0.5)", "foo[]"],
        ["foreColor", "rgba(255, 0, 0, 0.5)", "f[o]o"],
        ["foreColor", "nope", "f[o]o"],
        ["backColor", "nope", "f[o]o"],
        ["fontSize", "0", "f[o]o"],
        ["fontSize", "-5", "f[o]o"],
        ["fontName", "", "f[o]o"],
        ["insertOrderedList", "", "<p>a[b</p><p>c]d</p>"],
        ["insertUnorderedList", "", "<div>a[]</div>"],
        ["indent", "", "<p>a[b</p><p>c]d</p>"],
        ["outdent", "", "<blockquote><p>a[]</p><p>b</p></blockquote>"],
        ["insertHTML", "<div>a</div><div>b</div>", "foo[]bar"],
        ["insertHTML", "<p>x</p>", "foo[]bar<br>baz"],
        ["bold", "", "fo[o<i>b]ar</i>"],
        ["foreColor", "red", "fo[o<i>b]ar</i>"],
        ["outdent", "", "<blockquote><p>a[]</p></blockquote>"],
        ["outdent", "", "<blockquote><p>a</p><p>b[]</p></blockquote>"],
        ["outdent", "", "<blockquote><div>a[]</div><div>b</div></blockquote>"],
        ["outdent", "", "<ul><li>a</li><li>b[]</li></ul>"],
        ["outdent", "", "<ul><li>a</li><ul><li>b[]</li><li>c</li></ul></ul>"],
        ["insertUnorderedList", "", "<ul><li>a</li><li>b[]</li></ul>"],
        ["insertUnorderedList", "", "<ul><li>a[]</li><li>b</li></ul>"],
        ["insertOrderedList", "", "<h1>a[]</h1>"],
        ["insertOrderedList", "", "<blockquote>a[]</blockquote>"],
        ["foreColor", "hsl(0 100% 50% / 0.5)", "f[o]o"],
        ["foreColor", "transparent", "f[o]o"],
        ["backColor", "nope", "f[]oo"],
        ["fontName", "serif", "f[]oo"],
        ["hiliteColor", "yellow", "f[]oo"],
        ["createLink", "http://a.test/", "f[]oo"],
        ["unlink", "", '<a href="x">f[]oo</a>'],
        ["removeFormat", "", "f[]oo"],
        ["delete", "", "<p>[]foo</p>"],
        ["forwardDelete", "", "<p>foo[]</p>"],
        ["delete", "", "<p>a</p><p>[]b</p>"],
      ]) {
        editor.innerHTML = markup;
        const points: Array<[Node, number]> = [];
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        for (
          let node = walker.nextNode();
          node != null;
          node = walker.nextNode()
        )
          for (const mark of ["[", "]"]) {
            const text = node as Text;
            const at = text.data.indexOf(mark);
            if (at === -1) continue;
            text.deleteData(at, 1);
            points.push([text, at]);
          }
        const [start, end] = points;
        if (start != null && end != null)
          getSelection()?.setBaseAndExtent(start[0], start[1], end[0], end[1]);
        events.length = 0;
        let isDone = false;
        for (const name of command.split("+"))
          isDone = legacy.execCommand(name, false, value);
        out.push([
          command,
          value,
          markup,
          isDone,
          editor.getHTML(),
          events.splice(0),
        ]);
      }
      editor.remove();
      return out;
    },
    async selectionAroundTextControls() {
      const host = document.createElement("div");
      host.innerHTML =
        "<p>main <b>bold</b> text</p><input value=hello><textarea>area</textarea><div contenteditable>edit me</div>";
      document.body.append(host);
      const [p, input, area, edit] = ["p", "input", "textarea", "div"].map(
        (name) => host.querySelector(name),
      ) as [HTMLElement, HTMLInputElement, HTMLTextAreaElement, HTMLElement];
      const bold = host.querySelector("b")!;
      const text = p.firstChild as Text;
      const selection = getSelection()!;
      const names = new Map<unknown, string>([
        [p, "p"],
        [bold, "b"],
        [text, "text"],
        [bold.firstChild, "bold"],
        [input, "input"],
        [area, "textarea"],
        [edit, "edit"],
        [edit.firstChild, "edited"],
        [host, "host"],
        [document, "document"],
        [document.body, "body"],
      ]);
      const name = (node: unknown): string | null =>
        node == null ? null : (names.get(node) ?? "other");
      const frames = 2;
      const settle = async (): Promise<void> => {
        for (let frame = 0; frame < frames; frame += 1)
          await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => setTimeout(resolve, 100));
      };
      selection.removeAllRanges();
      await settle();
      const events: Array<string> = [];
      const listen = (event: Event): void => {
        events.push(`${event.type}:${name(event.target)}`);
      };
      for (const target of [document, input, area])
        for (const type of ["selectionchange", "select"])
          target.addEventListener(type, listen);
      const out: Array<Array<unknown>> = [];
      const step = async (label: string, run: () => void): Promise<void> => {
        run();
        await settle();
        out.push([
          label,
          selection.type,
          selection.rangeCount,
          selection.isCollapsed,
          String(selection),
          name(selection.anchorNode),
          selection.anchorOffset,
          name(selection.focusNode),
          selection.focusOffset,
          selection.direction,
          name(document.activeElement),
          input.selectionStart,
          input.selectionEnd,
          input.selectionDirection,
          area.selectionStart,
          area.selectionEnd,
          area.selectionDirection,
          events.splice(0).join(" "),
        ]);
      };
      await step("start", () => {});
      await step("collapse", () => {
        selection.collapse(text, 2);
      });
      await step("extend", () => {
        selection.extend(text, 4);
      });
      await step("extend back", () => {
        selection.extend(text, 0);
      });
      await step("base and extent", () => {
        selection.setBaseAndExtent(text, 1, bold.firstChild as Text, 2);
      });
      await step("base and extent back", () => {
        selection.setBaseAndExtent(bold.firstChild as Text, 2, text, 1);
      });
      await step("base and extent caret", () => {
        selection.setBaseAndExtent(text, 1, text, 1);
      });
      await step("addRange", () => {
        const range = document.createRange();
        range.setStart(text, 0);
        range.setEnd(bold.firstChild as Text, 1);
        selection.removeAllRanges();
        selection.addRange(range);
      });
      await step("selectAllChildren", () => {
        selection.selectAllChildren(bold);
      });
      await step("collapseToStart", () => {
        selection.collapseToStart();
      });
      await step("empty", () => {
        selection.empty();
      });
      await step("input focus", () => {
        input.focus();
      });
      await step("input select", () => {
        input.select();
      });
      await step("input backward", () => {
        input.setSelectionRange(1, 3, "backward");
      });
      await step("input caret", () => {
        input.setSelectionRange(2, 2);
      });
      await step("input backward again", () => {
        input.setSelectionRange(1, 3, "backward");
      });
      await step("input blur", () => {
        input.blur();
      });
      await step("input refocus", () => {
        input.focus();
      });
      await step("input value", () => {
        input.value = "hello world";
      });
      await step("input blur again", () => {
        input.blur();
      });
      await step("unfocused setSelectionRange", () => {
        input.setSelectionRange(0, 2);
      });
      await step("input focus again", () => {
        input.focus();
      });
      await step("textarea focus", () => {
        area.focus();
      });
      await step("textarea select", () => {
        area.select();
      });
      await step("collapse outside a focused textarea", () => {
        selection.collapse(p, 0);
      });
      await step("textarea blur", () => {
        area.blur();
      });
      await step("editable focus", () => {
        edit.focus();
      });
      await step("editable collapse", () => {
        selection.collapse(edit.firstChild, 3);
      });
      await step("editable extend", () => {
        selection.extend(edit.firstChild as Text, 5);
      });
      await step("editable blur", () => {
        edit.blur();
      });
      await step("input focus from none", () => {
        selection.removeAllRanges();
        input.focus();
      });
      await step("input removed", () => {
        input.remove();
      });
      for (const target of [document, input, area])
        for (const type of ["selectionchange", "select"])
          target.removeEventListener(type, listen);
      host.remove();
      selection.removeAllRanges();
      return out;
    },
    async navigatorIdentity() {
      const read = async (): Promise<Record<string, unknown>> => {
        const fields = [
          "userAgent",
          "appVersion",
          "appCodeName",
          "appName",
          "product",
          "productSub",
          "vendor",
          "vendorSub",
          "platform",
          "oscpu",
          "buildID",
          "standalone",
        ];
        const out: Record<string, unknown> = {};
        for (const field of fields)
          out[field] = Reflect.has(navigator, field)
            ? Reflect.get(navigator, field)
            : "(absent)";
        const data = (
          navigator as Navigator & {
            userAgentData?: {
              brands: unknown;
              mobile: boolean;
              platform: string;
              toJSON: () => unknown;
              getHighEntropyValues: (hints: Array<string>) => Promise<unknown>;
            };
          }
        ).userAgentData;
        if (data == null) out.userAgentData = "userAgentData" in navigator;
        else
          out.userAgentData = {
            tag: Object.prototype.toString.call(data),
            brands: data.brands,
            mobile: data.mobile,
            platform: data.platform,
            json: data.toJSON(),
            isFrozen: Object.isFrozen(data.brands),
            isSame: Object.is(data.brands, Reflect.get(data, "brands")),
            high: await data.getHighEntropyValues([
              "architecture",
              "bitness",
              "formFactors",
              "fullVersionList",
              "model",
              "platformVersion",
              "uaFullVersion",
              "wow64",
            ]),
            some: await data.getHighEntropyValues(["model", "nonsense"]),
          };
        return out;
      };
      const window = await read();
      const worker = new Worker(
        `data:text/javascript,${encodeURIComponent(
          `(${read.toString()})().then((out) => postMessage(out));`,
        )}`,
      );
      const inWorker = await new Promise((resolve) => {
        worker.addEventListener("message", (event) => {
          resolve(event.data);
        });
        worker.addEventListener("error", (event) => {
          resolve({ error: event.message });
        });
      });
      worker.terminate();
      return { window, worker: inWorker };
    },
    selectionModify() {
      const host = document.createElement("div");
      const paragraphs = [
        "Some <span>nested <b>bold <i>italic words</i> keep</b> going</span> to the end.",
        "aa <span>bb</span> cc dd",
        "aa<b> bb</b> cc",
        "one. two, three! four (five) six-seven 8.5 x",
        "One two. Three four? Five six! Seven",
        "Next para here. And more",
        "Last.",
      ];
      const wraps = [
        "aaa bbb ccc ddd eee fff",
        "aaa <b>bbb</b> ccc <i>ddd</i> eee fff",
        "aaa bbb ccc   ddd eee",
        "Some <span>nested <b>bold</b> keep</span> going on",
      ];
      const layouts = [
        ["p", "", "p", "", "p", ""],
        ["p", "margin: 0", "p", "margin: 0", "p", "margin: 0"],
        ["div", "", "div", "", "div", ""],
        ["h2", "", "p", "font-size: 20px; margin: 0 0 9px", "p", ""],
        ["p", "font-size: 20px; margin: 0 0 10px", "p", "", "p", ""],
      ];
      const texts = ["One two. Three", "Four five. Six.", "Seven"];
      host.innerHTML = [
        ...paragraphs.map((html, index) => `<p id="p${index}">${html}</p>`),
        ...wraps.map(
          (html, index) =>
            `<p id="w${index}" style="font: 13px monospace; margin: 0">${html}</p>`,
        ),
        ...layouts.map(
          (layout, index) =>
            `<div>${texts
              .map(
                (text, at) =>
                  `<${layout[at * 2]} id="s${index}${at}" style="${layout[at * 2 + 1]}">${text}</${layout[at * 2]}>`,
              )
              .join("")}</div>`,
        ),
        '<input id="field" value="field text">',
      ].join("");
      document.body.append(host);
      const ruler = document.createElement("span");
      ruler.style.font = "13px monospace";
      ruler.textContent = "0".repeat(10);
      host.append(ruler);
      const unit = ruler.getBoundingClientRect().width / 10;
      ruler.remove();
      for (const index of wraps.keys()) {
        const element = document.querySelector<HTMLElement>(`#w${index}`);
        if (element != null) element.style.width = `${unit * 12 + 0.5}px`;
      }
      const selection = document.getSelection();
      const byId = (id: string): HTMLElement => {
        const found = document.querySelector<HTMLElement>(`#${id}`);
        if (found == null) throw new Error(`no ${id}`);
        return found;
      };
      const where = (): Array<unknown> => {
        const node = selection?.focusNode;
        if (selection == null || node == null) return [];
        const element = (
          node instanceof Element ? node : node.parentElement
        )?.closest("[id]");
        if (element == null) return [node.nodeName, selection.focusOffset];
        const range = document.createRange();
        range.setStart(element, 0);
        range.setEnd(node, selection.focusOffset);
        return [
          element.id,
          range.toString().length,
          node.nodeType === 3
            ? (node.textContent ?? "").slice(0, 4)
            : node.nodeName,
          selection.focusOffset,
        ];
      };
      const walk = (
        id: string,
        at: number,
        step: string,
        count: number,
      ): Array<unknown> => {
        const element = byId(id);
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let left = at;
        let point: [Node, number] = [element, element.childNodes.length];
        for (
          let node = walker.nextNode();
          node != null;
          node = walker.nextNode()
        ) {
          const length = node.textContent?.length ?? 0;
          if (left <= length) {
            point = [node, left];
            break;
          }
          left -= length;
        }
        selection?.collapse(point[0], point[1]);
        const [alter = "", direction = "", granularity = ""] = step.split(
          " ",
          3,
        );
        const states: Array<unknown> = [];
        for (let index = 0; index < count; index++) {
          selection?.modify(alter, direction, granularity);
          states.push(where());
        }
        return states;
      };
      const results: Record<string, unknown> = {};
      for (const index of paragraphs.keys()) {
        const length = byId(`p${index}`).textContent.length;
        results[`p${index} words`] = [
          ...walk(`p${index}`, 0, "move forward word", 6),
          ...walk(`p${index}`, length, "move backward word", 6),
        ];
      }
      results.sentences = [
        ...walk("p4", 0, "move forward sentenceboundary", 6),
        ...walk("p4", 3, "move forward sentence", 6),
        ...walk("p6", 2, "move backward sentenceboundary", 3),
        ...walk("p6", 2, "move backward sentence", 6),
        ...walk("p4", 10, "move forward sentenceboundary", 2),
        ...walk("p4", 10, "move backward sentenceboundary", 2),
      ];
      for (const index of layouts.keys())
        results[`layout ${index}`] = [
          ...walk(`s${index}0`, 0, "move forward sentenceboundary", 7),
          ...walk(`s${index}0`, 0, "move forward sentence", 6),
          ...walk(`s${index}2`, 3, "move backward sentenceboundary", 3),
          ...walk(`s${index}2`, 3, "move backward sentence", 6),
        ];
      for (const index of wraps.keys()) {
        const id = `w${index}`;
        const length = byId(id).textContent.length;
        results[`wrap ${index}`] = [
          ...walk(id, 5, "move forward character", 12),
          ...walk(id, 14, "move backward character", 8),
          ...walk(id, 0, "move forward word", 6),
          ...walk(id, length, "move backward word", 6),
          ...walk(id, 1, "move forward lineboundary", 1),
          ...walk(id, 13, "move backward lineboundary", 1),
          ...walk(id, 13, "move forward lineboundary", 1),
          ...walk(id, 2, "move forward line", 2),
          ...walk(id, 9, "extend forward word", 2),
        ];
      }
      const field = byId("field") as HTMLInputElement;
      field.focus();
      field.setSelectionRange(2, 2);
      const states: Array<unknown> = [];
      for (const step of [
        "move forward word",
        "extend backward character",
        "move backward word",
        "extend forward lineboundary",
      ]) {
        const [alter = "", direction = "", granularity = ""] = step.split(
          " ",
          3,
        );
        selection?.modify(alter, direction, granularity);
        states.push([
          field.selectionStart,
          field.selectionEnd,
          field.selectionDirection,
        ]);
      }
      field.blur();
      results.field = states;
      host.remove();
      return results;
    },
    async printEvents() {
      const log: Array<Array<unknown>> = [];
      const query = matchMedia("print");
      let isPrinting = false;
      let isDone = false;
      const finish = { resolve: (): void => {} };
      const settled = new Promise<void>((resolve) => {
        finish.resolve = resolve;
      });
      const check = (): void => {
        if (isDone) return;
        const after = log.findLastIndex(([type]) => type === "beforeprint");
        const rest = log.slice(after);
        if (!(
          rest.some(([type]) => type === "afterprint") &&
          rest.some(([type, value]) => type === "change" && value === false)
        )) {
          return;
        }

        isDone = true;
        setTimeout(finish.resolve, 50);
      };
      query.addEventListener("change", () => {
        if (query.matches) isPrinting = true;
        log.push(["change", query.matches]);
        if (isPrinting) check();
      });
      for (const type of ["beforeprint", "afterprint"])
        addEventListener(type, (event) => {
          log.push([type, event.isTrusted, event.cancelable, query.matches]);
          queueMicrotask(() => {
            log.push([`${type} microtask`]);
          });
          if (isPrinting) check();
        });
      print();
      log.push(["returned"]);
      await Promise.race([
        settled,
        new Promise((resolve) => {
          setTimeout(resolve, 5000);
        }),
      ]);
      const last = log.findLastIndex(([type]) => type === "beforeprint");
      const pass = log.slice(last);
      const at = (type: string, value?: unknown): number =>
        pass.findIndex(
          (entry) =>
            entry[0] === type && (value === undefined || entry[1] === value),
        );
      return {
        returnsFirst: log.findIndex(([type]) => type === "returned") < last,
        beforeprint: pass[0]?.slice(1),
        afterprint: pass[at("afterprint")]?.slice(1),
        microtaskBeforeChange: at("beforeprint microtask") < at("change", true),
        changes: pass
          .filter(([type]) => type === "change")
          .map(([, value]) => value),
        afterprintAfterChange: at("afterprint") > at("change", true),
      };
    },
  };
