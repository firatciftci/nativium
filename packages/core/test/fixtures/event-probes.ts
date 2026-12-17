export const eventProbes = {
  constructedEvents() {
    const describe = (event: object): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      const skipped = new Set([
        "constructor",
        "timeStamp",
        "srcElement",
        "currentTarget",
        "target",
        "returnValue",
        "cancelBubble",
      ]);
      for (
        let prototype: object | null = Reflect.getPrototypeOf(event);
        prototype != null && prototype !== Object.prototype;
        prototype = Reflect.getPrototypeOf(prototype)
      )
        for (const key of Object.getOwnPropertyNames(prototype)) {
          if (
            skipped.has(key) ||
            Object.hasOwn(out, key) ||
            /^[A-Z_]+$/.test(key) ||
            Object.getOwnPropertyDescriptor(prototype, key)?.get == null
          )
            continue;
          try {
            const value: unknown = Reflect.get(event, key);
            out[key] =
              value === null || typeof value !== "object"
                ? value
                : Object.prototype.toString.call(value);
          } catch (error) {
            out[key] = `throws ${(error as Error).message}`;
          }
        }
      return out;
    };
    const make = (name: string, ...args: Array<unknown>): unknown => {
      try {
        const type = Reflect.get(globalThis, name) as new (
          ...rest: Array<unknown>
        ) => object;
        return describe(Reflect.construct(type, args));
      } catch (error) {
        return `${(error as Error).name}: ${(error as Error).message}`;
      }
    };
    const promise = Promise.resolve(1);
    const transfer = new DataTransfer();
    return [
      make("WheelEvent", "wheel"),
      make("WheelEvent", "wheel", {
        deltaX: 3.5,
        deltaY: -4,
        deltaZ: 1,
        deltaMode: 1,
        clientX: 5,
        button: 2,
        ctrlKey: true,
        movementX: 2,
        movementY: -3,
      }),
      make("WheelEvent", "wheel", {
        wheelDeltaX: 7,
        wheelDeltaY: 9,
        deltaY: 100,
      }),
      make("WheelEvent", "wheel", { deltaMode: 7, momentum: true }),
      make("WheelEvent", "wheel", { deltaY: Infinity }),
      make("WheelEvent", "wheel", { clientX: NaN, deltaZ: NaN }),
      make("WheelEvent", "wheel", { deltaX: -3.9, deltaY: 5e10 }),
      make("WheelEvent", "wheel", { deltaY: -0.5, deltaMode: -1 }),
      make("WheelEvent", "wheel", { wheelDeltaY: -120 }),
      make("WheelEvent"),
      make("MouseEvent", "click", {
        clientX: 10,
        clientY: 20,
        screenX: 1,
        movementX: 4,
        relatedTarget: document.body,
        button: 1,
        buttons: 3,
      }),
      make("MouseEvent", "mouseover", { relatedTarget: document.body }),
      make("MouseEvent", "mouseout", { relatedTarget: document.body }),
      make("MouseEvent", "x", { which: 4 }),
      make("DragEvent", "drag"),
      make("DragEvent", "drag", { dataTransfer: transfer, clientX: 3 }),
      make("DragEvent", "drag", { dataTransfer: {} }),
      make("CompositionEvent", "compositionend"),
      make("CompositionEvent", "compositionend", { data: "x", detail: 2 }),
      make("CompositionEvent", "compositionend", { data: null }),
      make("StorageEvent", "storage"),
      make("StorageEvent", "storage", {
        key: "k",
        oldValue: null,
        newValue: 5,
        url: "u",
        storageArea: localStorage,
      }),
      make("StorageEvent", "storage", { storageArea: {} }),
      make("PromiseRejectionEvent", "unhandledrejection", {
        promise,
        reason: 5,
      }),
      make("PromiseRejectionEvent", "unhandledrejection", { promise: 5 }),
      make("PromiseRejectionEvent", "unhandledrejection", {}),
      make("PromiseRejectionEvent", "unhandledrejection", 5),
      make("PromiseRejectionEvent", "unhandledrejection"),
      make("PointerEvent", "pointerdown", {
        tiltX: 10,
        tiltY: 20,
        twist: 30,
        tangentialPressure: 0.5,
        pressure: 0.3,
        pointerId: 2,
        pointerType: "pen",
        width: 3,
      }),
      make("PointerEvent", "pointerdown", {
        altitudeAngle: 1,
        azimuthAngle: 2,
      }),
      make("PointerEvent", "pointerdown", { tiltX: 0, tiltY: -30 }),
      make("PointerEvent", "pointerdown", { tiltX: -45, tiltY: 0 }),
      make("PointerEvent", "pointerdown", { tiltX: 90, tiltY: 10 }),
      make("PointerEvent", "pointerdown", { tiltX: 5, azimuthAngle: 1 }),
      make("PointerEvent", "pointerdown", { altitudeAngle: 0.5 }),
      make("PointerEvent", "pointerdown", { width: NaN }),
      make("PointerEvent", "pointerdown", { pressure: NaN }),
      make("PointerEvent", "pointerdown"),
      make("KeyboardEvent", "keydown", {
        key: "a",
        keyCode: 65,
        charCode: 0,
        which: 3,
      }),
      make("KeyboardEvent", "keypress", { charCode: 97 }),
      make("UIEvent", "x", { which: 4, detail: 1 }),
      make("FocusEvent", "focus"),
      make("TouchEvent", "touchstart"),
      make("InputEvent", "input"),
      make("AnimationEvent", "x", {
        animationName: "a",
        pseudoElement: "::before",
      }),
      make("TransitionEvent", "x", { propertyName: "a" }),
      make("FormDataEvent", "formdata"),
      make("FormDataEvent", "formdata", {}),
      make("SnapEvent", "snapchanged"),
      make("PopStateEvent", "popstate", {
        state: 1,
        hasUAVisualTransition: true,
      }),
      make("PopStateEvent", "popstate", { hasUAVisualTransition: 0 }),
    ];
  },
  eventInterfaceShapes() {
    const names =
      "Event UIEvent MouseEvent WheelEvent DragEvent PointerEvent KeyboardEvent CompositionEvent InputEvent FocusEvent TouchEvent CustomEvent StorageEvent PromiseRejectionEvent AnimationEvent TransitionEvent SnapEvent ClipboardEvent HashChangeEvent PopStateEvent SubmitEvent ToggleEvent ErrorEvent PageTransitionEvent FormDataEvent MediaQueryListEvent".split(
        " ",
      );
    const statics = new Set(["length", "name", "prototype"]);
    return names.map((name) => {
      const type = Reflect.get(globalThis, name) as new () => object;
      let created: unknown;
      try {
        created = Reflect.construct(type, []);
      } catch (error) {
        created = (error as Error).message;
      }
      return [
        name,
        type.length,
        Object.getOwnPropertyNames(type.prototype)
          .filter((key) => key !== "constructor")
          .toSorted(),
        Object.getOwnPropertyNames(type)
          .filter((key) => !statics.has(key))
          .toSorted(),
        (Reflect.getPrototypeOf(type) as { name: string }).name,
        typeof created === "string" ? created : "constructed",
      ];
    });
  },
  eventInitMethods() {
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        return (error as Error).message;
      }
    };
    const call = (
      target: object,
      method: string,
      args: Array<unknown>,
    ): unknown =>
      Reflect.apply(
        Reflect.get(target, method) as (...rest: Array<unknown>) => unknown,
        target,
        args,
      );
    const ui = new UIEvent("a", { detail: 3 });
    call(ui, "initUIEvent", ["b", true, true, null, 7.9]);
    const mouse = new MouseEvent("a");
    call(mouse, "initMouseEvent", [
      "click",
      true,
      false,
      null,
      2,
      10,
      20,
      30.7,
      40,
      true,
      false,
      true,
      false,
      65_537,
      document.body,
    ]);
    const keyboard = new KeyboardEvent("a", { keyCode: 9 });
    call(keyboard, "initKeyboardEvent", [
      "keydown",
      true,
      true,
      null,
      "Enter",
      3,
      true,
      true,
      false,
      true,
    ]);
    const composition = new CompositionEvent("a");
    call(composition, "initCompositionEvent", ["b", true, false, null, null]);
    const custom = new CustomEvent("a");
    call(custom, "initCustomEvent", ["b", true, true, { x: 1 }]);
    const storage = new StorageEvent("a");
    call(storage, "initStorageEvent", [
      "storage",
      true,
      false,
      "k",
      undefined,
      5,
      undefined,
      localStorage,
    ]);
    return {
      ui: [ui.type, ui.bubbles, ui.cancelable, ui.detail],
      mouse: [
        mouse.type,
        mouse.bubbles,
        mouse.detail,
        mouse.screenX,
        mouse.clientX,
        mouse.pageY,
        mouse.ctrlKey,
        mouse.shiftKey,
        mouse.button,
        mouse.which,
        mouse.relatedTarget === document.body,
      ],
      keyboard: [
        keyboard.type,
        keyboard.key,
        keyboard.location,
        keyboard.ctrlKey,
        keyboard.altKey,
        keyboard.metaKey,
        keyboard.which,
        KeyboardEvent.DOM_KEY_LOCATION_NUMPAD,
      ],
      composition: [composition.type, composition.data],
      custom: [custom.type, JSON.stringify(custom.detail)],
      storage: [
        storage.type,
        storage.key,
        storage.oldValue,
        storage.newValue,
        storage.url,
        storage.storageArea === localStorage,
      ],
      errors: [
        attempt(() => call(ui, "initUIEvent", [])),
        attempt(() => call(mouse, "initMouseEvent", [])),
        attempt(() => call(custom, "initCustomEvent", [])),
        attempt(() => call(storage, "initStorageEvent", [])),
        attempt(() =>
          call(storage, "initStorageEvent", [
            "x",
            false,
            false,
            null,
            null,
            null,
            "",
            {},
          ]),
        ),
        attempt(() => call({}, "initUIEvent", ["x"])),
        attempt(() =>
          Reflect.apply(
            Reflect.get(UIEvent.prototype, "initUIEvent") as () => void,
            new Event("x"),
            ["y"],
          ),
        ),
      ],
      inputRanges: new InputEvent("i").getTargetRanges().length,
      predicted: new PointerEvent("p").getPredictedEvents().length,
    };
  },
  windowHandlers() {
    const own = (target: object): Array<string> =>
      Object.getOwnPropertyNames(target)
        .filter(
          (name) =>
            name.startsWith("on") &&
            !name.startsWith("ondevice") &&
            name !== "onpointerrawupdate",
        )
        .toSorted();
    const handler = (): number => 1;
    const forwarded = own(HTMLBodyElement.prototype).map((name) => {
      Reflect.set(document.body, name, handler);
      const isShared = Reflect.get(globalThis, name) === handler;
      const isKept = Reflect.get(document.body, name) === handler;
      Reflect.set(globalThis, name, null);
      Reflect.set(document.body, name, null);
      return [name, isShared, isKept];
    });
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "onresize");
    const fired: Array<string> = [];
    Reflect.set(globalThis, "onorientationchange", (event: Event) =>
      fired.push(event.type),
    );
    globalThis.dispatchEvent(new Event("orientationchange"));
    Reflect.set(globalThis, "onorientationchange", "text");
    return {
      window: own(globalThis),
      body: own(HTMLBodyElement.prototype),
      frameset: own(HTMLFrameSetElement.prototype),
      element: own(HTMLElement.prototype).filter((name) =>
        name.startsWith("ontouch"),
      ),
      document: own(Document.prototype).filter((name) =>
        name.startsWith("ontouch"),
      ),
      svg: own(SVGElement.prototype).filter((name) =>
        name.startsWith("ontouch"),
      ),
      math: own(MathMLElement.prototype).filter((name) =>
        name.startsWith("ontouch"),
      ),
      forwarded,
      descriptor: [
        typeof descriptor?.get,
        typeof descriptor?.set,
        descriptor?.enumerable,
        descriptor?.configurable,
      ],
      fired,
      cleared: Reflect.get(globalThis, "onorientationchange"),
      orientation: [
        Reflect.get(globalThis, "orientation"),
        typeof Object.getOwnPropertyDescriptor(globalThis, "orientation")?.get,
      ],
    };
  },
  syntheticClicks() {
    const out: Array<unknown> = [];
    const record = (event: Event): void => {
      const click = event as PointerEvent;
      out.push([
        (click.target as Element).localName,
        Object.prototype.toString.call(click),
        click.isTrusted,
        click.pointerId,
        click.pointerType,
        click.isPrimary,
        click.width,
        click.detail,
        click.clientX,
        click.composed,
        Object.is(click.view, globalThis),
        click.buttons,
      ]);
    };
    const button = document.createElement("button");
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    label.append("x", input);
    document.body.append(button, label);
    button.addEventListener("click", record);
    input.addEventListener("click", record);
    button.click();
    label.click();
    button.remove();
    label.remove();
    return out;
  },
  mouseCoordinates() {
    const out: Array<unknown> = [];
    for (const value of [10.5, -10.5, 10.7, -10.2, 0.5, 2_147_483_648.5]) {
      const event = new MouseEvent("click", {
        clientX: value,
        screenX: value,
        movementX: value,
        clientY: value,
      });
      out.push([
        value,
        event.clientX,
        event.x,
        event.pageX,
        event.screenX,
        event.offsetX,
        event.layerX,
        event.movementX,
      ]);
    }
    for (const value of [10.5, -3.5]) {
      const event = new PointerEvent("pointerdown", {
        width: value,
        clientX: value,
        tiltX: value,
        twist: value,
      });
      out.push([
        value,
        event.width,
        event.clientX,
        event.pageX,
        event.tiltX,
        event.twist,
      ]);
    }
    const host = document.createElement("div");
    host.style.cssText =
      "position: absolute; left: 30px; top: 300px; width: 200px; height: 100px; border: 5px solid; padding: 3px";
    const inner = document.createElement("span");
    inner.style.cssText =
      "display: block; margin-left: 20px; width: 50px; height: 20px; border-left: 4px solid";
    host.append(inner);
    const flow = document.createElement("p");
    flow.style.cssText =
      "margin: 0; width: 40px; height: 40px; border: 2px solid";
    document.body.prepend(flow);
    document.body.append(host);
    const record = (event: Event): void => {
      const mouse = event as MouseEvent;
      out.push([
        (mouse.target as Element).localName,
        mouse.offsetX,
        mouse.offsetY,
        mouse.layerX,
        mouse.layerY,
        mouse.pageX,
        String(Reflect.get(mouse, "fromElement")),
        String(Reflect.get(mouse, "toElement")),
      ]);
    };
    for (const target of [host, inner, flow])
      target.addEventListener("click", record);
    const box = inner.getBoundingClientRect();
    inner.dispatchEvent(
      new MouseEvent("click", {
        clientX: box.left + 10.5,
        clientY: box.top + 5,
      }),
    );
    host.dispatchEvent(new MouseEvent("click", { clientX: 40, clientY: 310 }));
    const area = flow.getBoundingClientRect();
    flow.dispatchEvent(
      new MouseEvent("click", {
        clientX: area.left + 7,
        clientY: area.top + 9,
      }),
    );
    host.remove();
    flow.remove();
    return out;
  },
};
