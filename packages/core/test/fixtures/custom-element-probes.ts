const failure = (run: () => unknown): string => {
  try {
    run();
    return "none";
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : "?";
  }
};

const lifecycle = (
  log: Array<string>,
  observed: Array<string>,
): CustomElementConstructor =>
  class extends HTMLElement {
    static get observedAttributes(): Array<string> {
      return observed;
    }

    constructor() {
      super();
      log.push(
        `construct ${this.localName} ${this.attributes.length} ${this.isConnected}`,
      );
    }

    connectedCallback(): void {
      log.push(`connected ${this.localName} ${this.isConnected}`);
    }

    disconnectedCallback(): void {
      log.push(`disconnected ${this.localName}`);
    }

    attributeChangedCallback(
      name: string,
      previous: string | null,
      value: string | null,
    ): void {
      log.push(`attribute ${name} ${String(previous)} ${String(value)}`);
    }
  };

export const customElementHelpers = { failure, lifecycle };

export const customElementProbes: Record<string, () => unknown> = {
  registry() {
    const name = "x-registry";
    const Type = class extends HTMLElement {};
    const out: Array<unknown> = [customElements.get(name) === undefined];
    customElements.define(name, Type);
    out.push(
      customElements.get(name) === Type,
      customElements.getName(Type) === name,
      customElements.getName(class extends HTMLElement {}),
      failure(() => {
        customElements.define(name, class extends HTMLElement {});
      }),
      failure(() => {
        customElements.define("x-other", Type);
      }),
      failure(() => {
        customElements.define("nodash", class extends HTMLElement {});
      }),
      failure(() => {
        customElements.define("font-face", class extends HTMLElement {});
      }),
      failure(() => {
        customElements.define("x-ext", class extends HTMLElement {}, {
          extends: "x-thing",
        });
      }),
      failure(() => {
        customElements.define("x-bad", {} as CustomElementConstructor);
      }),
      failure(() => new HTMLElement()),
      failure(() => {
        Reflect.apply(HTMLElement, {}, []);
      }),
    );
    const element = new Type();
    out.push(
      element.localName,
      element instanceof Type,
      element instanceof HTMLElement,
      document.createElement("div") instanceof Type,
      element.constructor === Type,
      element.matches(":defined"),
    );
    return out;
  },
  async whenDefined() {
    const name = "x-later";
    const log: Array<string> = [];
    void customElements.whenDefined(name).then((value) => {
      log.push(typeof value);
    });
    let rejected = "resolved";
    try {
      await customElements.whenDefined("nodash");
    } catch (error) {
      rejected = error instanceof Error ? error.name : "?";
    }
    customElements.define(name, class extends HTMLElement {});
    await Promise.resolve();
    await Promise.resolve();
    return [log, rejected];
  },
  lifecycleOrder() {
    const log: Array<string> = [];
    const name = "x-life";
    customElements.define(name, lifecycle(log, ["data-a", "data-c"]));
    const element = document.createElement(name);
    element.dataset.a = "1";
    element.dataset.b = "2";
    element.dataset.a = "1";
    delete element.dataset.missing;
    document.body.append(element);
    const holder = document.createElement("div");
    document.body.append(holder);
    holder.append(element);
    element.toggleAttribute("data-c");
    delete element.dataset.a;
    holder.remove();
    element.remove();
    const wrapper = document.createElement("section");
    wrapper.innerHTML = `<${name} data-a="x" data-c="y"></${name}>`;
    log.push("parsed");
    document.body.append(wrapper);
    wrapper.remove();
    return log;
  },
  upgrades() {
    const log: Array<string> = [];
    const name = "x-up";
    const connected = document.createElement(name);
    connected.dataset.a = "1";
    document.body.append(connected);
    const detached = document.createElement(name);
    const inShadow = document.createElement("div");
    inShadow.attachShadow({ mode: "open" }).innerHTML = `<${name}></${name}>`;
    document.body.append(inShadow);
    const out: Array<unknown> = [
      connected.matches(":defined"),
      connected.matches(":not(:defined)"),
    ];
    customElements.define(name, lifecycle(log, ["data-a"]));
    log.push("defined");
    out.push(connected.matches(":defined"), detached.matches(":defined"));
    customElements.upgrade(detached);
    out.push(detached.matches(":defined"));
    document.body.append(detached);
    connected.remove();
    detached.remove();
    inShadow.remove();
    return [out, log];
  },
  definedStyles() {
    const style = document.createElement("style");
    const name = "x-styled";
    style.textContent = `${name}:not(:defined) { display: none } ${name}:defined { display: block; width: 33px }`;
    document.head.append(style);
    const element = document.createElement(name);
    document.body.append(element);
    const before = getComputedStyle(element).display;
    customElements.define(name, class extends HTMLElement {});
    const after = [
      getComputedStyle(element).display,
      getComputedStyle(element).width,
    ];
    element.remove();
    style.remove();
    return [before, after];
  },
  builtIns() {
    const name = "x-button";
    class Fancy extends HTMLButtonElement {
      constructor() {
        super();
        this.dataset.made = "yes";
      }
    }
    customElements.define(name, Fancy, { extends: "button" });
    const created = document.createElement("button", { is: name });
    const holder = document.createElement("div");
    holder.innerHTML = `<button is="${name}">a</button><button>b</button>`;
    const [parsed, plain] = [...holder.children];
    return [
      created instanceof Fancy,
      created instanceof HTMLButtonElement,
      created.localName,
      created.dataset.made,
      created.outerHTML,
      parsed instanceof Fancy,
      plain instanceof Fancy,
      parsed?.getAttribute("is") === name,
      failure(() => new Fancy()),
    ];
  },
  failures() {
    const name = "x-throws";
    const errors: Array<string> = [];
    const listener = (event: ErrorEvent): void => {
      errors.push(event.message.replace(/^Uncaught /, ""));
      event.preventDefault();
    };
    addEventListener("error", listener);
    customElements.define(
      name,
      class extends HTMLElement {
        constructor() {
          super();
          throw new Error("boom");
        }
      },
    );
    const holder = document.createElement("div");
    holder.innerHTML = `<${name}></${name}>`;
    const isFirstDefined = holder.firstElementChild?.matches(":defined");
    const mismatch = "x-mismatch";
    customElements.define(
      mismatch,
      class extends HTMLElement {
        constructor() {
          super();
          return document.createElement("div");
        }
      },
    );
    holder.innerHTML = `<${mismatch}></${mismatch}>`;
    removeEventListener("error", listener);
    return [
      errors.length,
      isFirstDefined,
      holder.firstElementChild?.matches(":defined"),
    ];
  },
  internals() {
    const log: Array<string> = [];
    class Field extends HTMLElement {
      static get formAssociated(): boolean {
        return true;
      }

      declare internals: ElementInternals;

      constructor() {
        super();
        this.internals = this.attachInternals();
      }

      formAssociatedCallback(form: HTMLFormElement | null): void {
        log.push(`associated ${form?.id ?? "none"}`);
      }

      formDisabledCallback(isDisabled: boolean): void {
        log.push(`disabled ${isDisabled}`);
      }

      formResetCallback(): void {
        log.push("reset");
        this.internals.setFormValue("");
      }
    }
    customElements.define("x-field", Field);
    const form = document.createElement("form");
    form.id = "owner";
    form.innerHTML = `<label id="caption">Name <x-field name="field"></x-field></label><fieldset><x-field name="inner"></x-field></fieldset><input name="plain" value="p">`;
    document.body.append(form);
    const [field, inner] = form.querySelectorAll<Field>("x-field");
    if (field == null || inner == null) return "missing";
    const out: Array<unknown> = [];
    const record = (...values: Array<unknown>): void => {
      out.push(...values);
    };
    field.internals.setFormValue("one");
    const data = new FormData();
    data.append("a", "1");
    data.append("b", "2");
    inner.internals.setFormValue(data);
    record([...new FormData(form)]);
    record(
      field.internals.form === form,
      field.internals.labels.length,
      field.internals.willValidate,
      field.internals.validity.valid,
      field.matches(":valid"),
    );
    record(failure(() => field.internals.setValidity({ valueMissing: true })));
    field.internals.setValidity({ valueMissing: true }, "Fill this in");
    record(
      field.internals.validity.valid,
      field.internals.validity.valueMissing,
      field.internals.validationMessage,
      field.matches(":invalid"),
      form.checkValidity(),
      field.internals.checkValidity(),
    );
    field.internals.setValidity({});
    record(field.internals.validity.valid, field.matches(":valid"));
    form.querySelector("fieldset")?.setAttribute("disabled", "");
    record(inner.internals.willValidate, [...new FormData(form).keys()]);
    form.querySelector("fieldset")?.removeAttribute("disabled");
    field.setAttribute("readonly", "");
    record(field.internals.willValidate);
    form.reset();
    record([...new FormData(form)].length);
    field.remove();
    record(failure(() => field.attachInternals()));
    record(failure(() => document.createElement("div").attachInternals()));
    class Plain extends HTMLElement {
      constructor() {
        super();
        this.attachInternals();
      }
    }
    customElements.define("x-plain-internals", Plain);
    const plain = document.createElement("x-plain-internals") as Plain & {
      internals?: ElementInternals;
    };
    record(plain.localName);
    form.remove();
    return [out, log];
  },
  formSelectors() {
    class Associated extends HTMLElement {
      static readonly formAssociated = true;
    }
    customElements.define("x-associated", Associated);
    customElements.define("x-unassociated", class extends HTMLElement {});
    const holder = document.createElement("div");
    holder.innerHTML = `<style>
      #sample :disabled { --disabled: yes }
      #sample :enabled { --enabled: yes }
      #sample :checked { --checked: yes }
    </style>
    <fieldset>
      <legend><x-associated></x-associated></legend>
      <x-associated checked></x-associated>
      <x-unassociated checked></x-unassociated>
      <div checked></div>
      <button checked>Button</button>
      <input checked>
      <input type="CheckBox" checked>
      <input type="radio" checked>
    </fieldset>
    <select><option checked>One</option><option selected>Two</option></select>`;
    holder.id = "sample";
    document.body.append(holder);
    const fieldset = holder.querySelector("fieldset");
    const elements = [
      ...holder.querySelectorAll(
        ":scope > :not(style), :scope > * :not(legend)",
      ),
    ];
    const read = (): Array<string> =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        const states = ["checked", "disabled", "enabled"].map(
          (name) =>
            `${name} ${element.matches(`:${name}`)} ${style.getPropertyValue(`--${name}`)}`,
        );
        return `${element.localName} ${states.join(", ")}`;
      });
    const out = [read()];
    fieldset?.setAttribute("disabled", "");
    out.push(read());
    fieldset?.removeAttribute("disabled");
    for (const element of elements.slice(1))
      element.setAttribute("disabled", "");
    out.push(read());
    for (const element of elements.slice(1))
      element.removeAttribute("disabled");
    out.push(read());
    holder.remove();
    return out;
  },
  states() {
    class Toggle extends HTMLElement {
      declare internals: ElementInternals;

      constructor() {
        super();
        this.internals = this.attachInternals();
      }
    }
    customElements.define("x-toggle", Toggle);
    const style = document.createElement("style");
    style.textContent =
      "x-toggle { display: block; width: 10px } x-toggle:state(on) { width: 20px } x-toggle:not(:state(on)) { height: 3px }";
    document.head.append(style);
    const toggle = document.createElement("x-toggle") as Toggle;
    document.body.append(toggle);
    const out: Array<unknown> = [
      getComputedStyle(toggle).width,
      getComputedStyle(toggle).height,
    ];
    toggle.internals.states.add("on");
    out.push(
      toggle.internals.states.has("on"),
      toggle.internals.states.size,
      toggle.matches(":state(on)"),
      getComputedStyle(toggle).width,
    );
    toggle.internals.states.delete("on");
    out.push(toggle.matches(":state(on)"), getComputedStyle(toggle).width);
    toggle.internals.states.add("a");
    toggle.internals.states.add("b");
    out.push(
      [...toggle.internals.states],
      toggle.internals.states instanceof CustomStateSet,
    );
    toggle.internals.states.clear();
    out.push(
      toggle.internals.states.size,
      failure(() => new CustomStateSet()),
    );
    toggle.remove();
    style.remove();
    return out;
  },
  aria() {
    class Labeled extends HTMLElement {
      declare internals: ElementInternals;

      constructor() {
        super();
        this.internals = this.attachInternals();
      }
    }
    customElements.define("x-labeled", Labeled);
    const element = document.createElement("x-labeled") as Labeled;
    element.internals.role = "button";
    element.internals.ariaLabel = "Press";
    const plain = document.createElement("div");
    plain.ariaLabel = "Hi";
    plain.role = "note";
    const out: Array<unknown> = [
      element.internals.role,
      element.internals.ariaLabel,
      element.getAttribute("role"),
      element.role,
      plain.getAttribute("aria-label"),
      plain.getAttribute("role"),
      plain.ariaLabel,
    ];
    plain.ariaLabel = null;
    out.push(plain.hasAttribute("aria-label"));
    element.internals.ariaLabel = null;
    out.push(element.internals.ariaLabel);
    return out;
  },
  shadowedElement() {
    const name = "x-card";
    customElements.define(
      name,
      class extends HTMLElement {
        constructor() {
          super();
          const root = this.attachShadow({ mode: "open" });
          root.innerHTML =
            "<style>:host { display: block; padding: 3px } ::slotted(*) { margin: 0 }</style><slot></slot>";
        }
      },
    );
    const element = document.createElement(name);
    element.innerHTML = "<p>inside</p>";
    document.body.append(element);
    const paragraph = element.querySelector("p");
    const out = [
      getComputedStyle(element).paddingTop,
      paragraph == null ? "" : getComputedStyle(paragraph).marginTop,
      paragraph?.assignedSlot?.localName,
    ];
    element.remove();
    return out;
  },
};
