import type { VNode } from "preact";
import type { ReactElement } from "react";
import type { VNode as VueNode } from "vue";
import { createElement as preactElement, render as preactRender } from "preact";
import { useState as usePreactState } from "preact/hooks";
import { createElement, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { mount, flushSync as svelteFlush } from "svelte";
import { createApp, h, ref, render } from "vue";
import "@nativium/ui";
import Booleans from "./Booleans.svelte";
import Controlled from "./Controlled.svelte";
import Menu from "./Menu.svelte";
import { state } from "./state.svelte.ts";

type Value = boolean | null | undefined;

export type IsKept = (event: Event) => boolean;

type Framework = {
  show: (
    target: HTMLElement,
    tag: string,
    name: string,
    values: ReadonlyArray<Value>,
  ) => void;
  menu: (target: HTMLElement, onClick: (event: Event) => void) => void;
  controlled: (target: HTMLElement, isKept: IsKept) => void;
};

const SIZES = ["small", "large"];

const frameworks: Record<string, Framework> = {
  preact: {
    show(target, tag, name, values) {
      for (const value of values)
        preactRender(preactElement(tag, { [name]: value }), target);
    },
    menu(target, onClick) {
      const item = preactElement("nv-menuitemcheckbox", { onClick }, "Bold");
      preactRender(preactElement("nv-menu", { open: true }, item), target);
    },
    controlled(target, isKept) {
      const Controls = (): VNode => {
        const [isBold, setBold] = usePreactState(false);
        const [size, setSize] = usePreactState("small");
        const bold = {
          keepOpen: true,
          checked: isBold,
          onClick: (event: Event) => {
            if (isKept(event)) setBold(!isBold);
          },
        };
        const radios = SIZES.map((each) => {
          const radio = {
            key: each,
            keepOpen: true,
            checked: size === each,
            onClick: (event: Event) => {
              if (isKept(event)) setSize(each);
            },
          };
          return preactElement("nv-menuitemradio", radio, each);
        });
        return preactElement(
          "div",
          null,
          preactElement(
            "nv-menu",
            { open: true },
            preactElement("nv-menuitemcheckbox", bold, "bold"),
            radios,
          ),
          preactElement("output", null, `${isBold} ${size}`),
        );
      };
      preactRender(preactElement(Controls, null), target);
    },
  },
  react: {
    show(target, tag, name, values) {
      const root = createRoot(target);
      for (const value of values)
        flushSync(() => {
          root.render(createElement(tag, { [name]: value }));
        });
    },
    menu(target, onClick) {
      const item = createElement("nv-menuitemcheckbox", { onClick }, "Bold");
      flushSync(() => {
        createRoot(target).render(
          createElement("nv-menu", { open: true }, item),
        );
      });
    },
    controlled(target, isKept) {
      const Controls = (): ReactElement => {
        const [isBold, setBold] = useState(false);
        const [size, setSize] = useState("small");
        const bold = {
          keepOpen: true,
          checked: isBold,
          onClick: (event: { nativeEvent: Event }) => {
            if (isKept(event.nativeEvent)) setBold(!isBold);
          },
        };
        const radios = SIZES.map((each) => {
          const radio = {
            key: each,
            keepOpen: true,
            checked: size === each,
            onClick: (event: { nativeEvent: Event }) => {
              if (isKept(event.nativeEvent)) setSize(each);
            },
          };
          return createElement("nv-menuitemradio", radio, each);
        });
        return createElement(
          "div",
          null,
          createElement(
            "nv-menu",
            { open: true },
            createElement("nv-menuitemcheckbox", bold, "bold"),
            radios,
          ),
          createElement("output", null, `${isBold} ${size}`),
        );
      };
      flushSync(() => {
        createRoot(target).render(createElement(Controls));
      });
    },
  },
  svelte: {
    show(target, _tag, name, values) {
      state.value = values.at(0);
      mount(Booleans, { target, props: { name } });
      for (const value of values) {
        state.value = value;
        svelteFlush();
      }
    },
    menu(target, onclick) {
      mount(Menu, { target, props: { onclick } });
      svelteFlush();
    },
    controlled(target, isKept) {
      mount(Controlled, { target, props: { isKept } });
      svelteFlush();
    },
  },
  vue: {
    show(target, tag, name, values) {
      for (const value of values) render(h(tag, { [name]: value }), target);
    },
    menu(target, onClick) {
      const item = h("nv-menuitemcheckbox", { onClick }, "Bold");
      render(h("nv-menu", { open: true }, [item]), target);
    },
    controlled(target, isKept) {
      const setup = (): (() => VueNode) => {
        const isBold = ref(false);
        const size = ref("small");
        const bold = (event: Event): void => {
          if (isKept(event)) isBold.value = !isBold.value;
        };
        const radio = (each: string): VueNode =>
          h(
            "nv-menuitemradio",
            {
              keepOpen: true,
              checked: size.value === each,
              onClick: (event: Event) => {
                if (isKept(event)) size.value = each;
              },
            },
            each,
          );
        return () =>
          h("div", [
            h("nv-menu", { open: true }, [
              h(
                "nv-menuitemcheckbox",
                { keepOpen: true, checked: isBold.value, onClick: bold },
                "bold",
              ),
              ...SIZES.map((each) => radio(each)),
            ]),
            h("output", `${isBold.value} ${size.value}`),
          ]);
      };
      createApp({ setup }).mount(target);
    },
  },
};

function stage(): HTMLElement {
  const target = document.createElement("div");
  document.body.replaceChildren(target);
  return target;
}

function read(target: HTMLElement, tag: string, name: string): unknown {
  return Reflect.get(target.querySelector(tag) ?? {}, name);
}

export function show(
  framework: string,
  tag: string,
  name: string,
  values: ReadonlyArray<Value>,
): unknown {
  const target = stage();
  frameworks[framework]?.show(target, tag, name, values);
  return read(target, tag, name);
}

export function parse(html: string, tag: string, name: string): unknown {
  const target = stage();
  target.innerHTML = html;
  return read(target, tag, name);
}

export async function choose(
  framework: string,
  method: "preventDefault" | "stopPropagation",
): Promise<{ isOpen: unknown; isChecked: unknown }> {
  const target = stage();
  frameworks[framework]?.menu(target, (event) => {
    event[method]();
  });
  target.querySelector("nv-menuitemcheckbox")?.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  return {
    isOpen: read(target, "nv-menu", "open"),
    isChecked: read(target, "nv-menuitemcheckbox", "checked"),
  };
}

const chosen: { isCanceled: boolean; log: Array<string> } = {
  isCanceled: false,
  log: [],
};

function named(event: Event): string {
  const item = event.target as HTMLElementTagNameMap["nv-menuitemcheckbox"];
  return `${event.type} ${item.textContent.trim()} ${item.checked}`;
}

export function control(framework: string, isCanceled: boolean): void {
  chosen.isCanceled = isCanceled;
  chosen.log = [];
  const target = stage();
  target.addEventListener("change", (event) => {
    chosen.log.push(named(event));
  });
  frameworks[framework]?.controlled(target, (event) => {
    chosen.log.push(named(event));
    if (chosen.isCanceled) event.preventDefault();
    return !chosen.isCanceled;
  });
}

export function controlled(): {
  state: string;
  checked: Array<string>;
  log: Array<string>;
} {
  const items = document.querySelectorAll<
    HTMLElementTagNameMap["nv-menuitemcheckbox"]
  >("nv-menuitemcheckbox, nv-menuitemradio");
  return {
    state: document.querySelector("output")?.textContent ?? "",
    checked: [...items]
      .filter((item) => item.checked)
      .map((item) => item.textContent.trim()),
    log: chosen.log,
  };
}

Object.assign(globalThis, { show, parse, choose, control, controlled });
