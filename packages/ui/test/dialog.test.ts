import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch, walk } from "@nativium/core/headless";
import { internals, nodeIdOf } from "@nativium/core/internal/headless";
import { afterEach, expect, it } from "vitest";
import "@nativium/ui/dialog";

const apps: Array<Headless> = [];
const log: Array<string> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
  log.length = 0;
});

const markup = (attributes: string): string => `
<main class="main">
  <button class="trigger" commandfor="edit" command="--show">Edit</button>
</main>
<nv-dialog id="edit" aria-labelledby="title" class="panel" style="padding: 24px" ${attributes}>
  <h2 id="title">Edit profile</h2>
  <input class="name">
  <form method="dialog"><button class="save" value="saved">Save</button></form>
</nv-dialog>`;

function open(attributes = ""): Headless {
  const app = launch((body) => {
    body.innerHTML = markup(attributes);
    const dialog = body.querySelector("nv-dialog");
    for (const type of ["beforetoggle", "toggle", "cancel", "close"])
      dialog?.addEventListener(type, (event) => {
        const state = event instanceof ToggleEvent ? `:${event.newState}` : "";
        log.push(`${type}${state}`);
      });
  });
  apps.push(app);
  return app;
}

function dialogOf(app: Headless): HTMLElementTagNameMap["nv-dialog"] {
  return app.find(
    (element) => element.localName === "nv-dialog",
  ) as HTMLElementTagNameMap["nv-dialog"];
}

function inner(app: Headless): HTMLDialogElement {
  const dialog = dialogOf(app).shadowRoot?.querySelector("dialog");
  if (dialog == null) throw new Error("no inner dialog");
  return dialog;
}

function byClass(app: Headless, name: string): HTMLElement {
  return app.find((element) => element.classList.contains(name));
}

async function frame(app: Headless): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  app.settle();
}

it("presents from a command as a native surface, with the events of a modal dialog", async () => {
  const app = open();
  app.tap(byClass(app, "trigger"));
  await frame(app);
  const [surface] = app.surfaces();
  expect(surface?.name).toBe("dialog");
  expect(surface?.props.surface).toBe(nodeIdOf(inner(app)));
  expect(dialogOf(app).open).toBe(true);
  expect(dialogOf(app).hasAttribute("open")).toBe(true);
  expect(log).toEqual(["beforetoggle:open", "toggle:open"]);
  expect(app.focused().classList.contains("name")).toBe(true);
  expect(app.rect(inner(app)).width).toBe(390);
  const nodes = [...walk(app.a11y())];
  expect(nodes.find((node) => node.role === "dialog")?.modal).toBe(true);
  expect(
    nodes.some((node) => node.name === "Edit" && node.role === "button"),
  ).toBe(false);
});

it("mounts no native view until it first opens, and keeps it after it closes", async () => {
  const app = open();
  await frame(app);
  const views = (): Array<string> =>
    [...internals(app).natives.views.values()].map((view) => view.name);
  expect(views()).toEqual([]);
  app.tap(byClass(app, "trigger"));
  await frame(app);
  expect(views()).toEqual(["dialog"]);
  dialogOf(app).close();
  await frame(app);
  expect(app.surfaces()).toEqual([]);
  expect(views()).toEqual(["dialog"]);
  const dialog = dialogOf(app);
  dialog.remove();
  app.settle();
  document.body.append(dialog);
  await frame(app);
  expect(views()).toEqual([]);
});

it("draws its skeleton with appearance: base", async () => {
  const app = open();
  dialogOf(app).style.setProperty("appearance", "base");
  app.tap(byClass(app, "trigger"));
  await frame(app);
  expect(app.surfaces()).toEqual([]);
  expect(dialogOf(app).open).toBe(true);
  expect(inner(app).open).toBe(true);
  expect(log).toEqual(["beforetoggle:open", "toggle:open"]);
});

it.fails("names the dialog from the host's aria-labelledby", async () => {
  const app = open();
  dialogOf(app).show();
  await frame(app);
  const names: Array<string> = [];
  for (const node of walk(app.a11y()))
    if (node.role === "dialog") names.push(node.name ?? "");
  expect(names).toEqual(["Edit profile"]);
});

it("takes taps on its content", async () => {
  const app = open();
  dialogOf(app).show();
  await frame(app);
  app.tap(byClass(app, "save"));
  await frame(app);
  expect(dialogOf(app).open).toBe(false);
});

it("closes on a swipe or a tap outside, after a cancel event", async () => {
  const app = open();
  dialogOf(app).show();
  await frame(app);
  log.length = 0;
  expect(app.dismiss("outside")).toBe(true);
  await frame(app);
  expect(log).toEqual([
    "cancel",
    "beforetoggle:closed",
    "toggle:closed",
    "close",
  ]);
  expect(dialogOf(app).open).toBe(false);
  expect(app.surfaces()).toEqual([]);
});

it("stays open when the cancel event is canceled", async () => {
  const app = open();
  dialogOf(app).addEventListener("cancel", (event) => {
    event.preventDefault();
  });
  dialogOf(app).show();
  await frame(app);
  expect(app.dismiss("escape")).toBe(false);
  await frame(app);
  expect(dialogOf(app).open).toBe(true);
  expect(app.surfaces()).toHaveLength(1);
});

it("follows closedby for each way of dismissing", async () => {
  const app = open('closedby="closerequest"');
  dialogOf(app).show();
  await frame(app);
  expect(app.dismiss("outside")).toBe(false);
  expect(dialogOf(app).open).toBe(true);
  expect(app.dismiss("escape")).toBe(true);
  await frame(app);
  expect(dialogOf(app).open).toBe(false);
});

it("closes from a dialog form with the submitter's value", async () => {
  const app = open();
  dialogOf(app).show();
  await frame(app);
  byClass(app, "save").click();
  await frame(app);
  expect(dialogOf(app).open).toBe(false);
  expect(dialogOf(app).returnValue).toBe("saved");
  expect(app.surfaces()).toEqual([]);
});

it("opens and closes when the open property changes", async () => {
  const app = open();
  dialogOf(app).open = true;
  await frame(app);
  expect(app.surfaces()).toHaveLength(1);
  dialogOf(app).open = false;
  await frame(app);
  expect(log).toEqual([
    "beforetoggle:open",
    "toggle:open",
    "beforetoggle:closed",
    "toggle:closed",
    "close",
  ]);
  expect(app.surfaces()).toEqual([]);
});
