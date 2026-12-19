import "./setup.ts";
import { launch } from "@nativium/core/headless";
import { afterAll, expect, it } from "vitest";
import "@nativium/ui/dialog";
import { webPage } from "./web.ts";

async function scenario(): Promise<Array<string>> {
  const log: Array<string> = [];
  document.body.innerHTML = `<button id="trigger" commandfor="edit" command="--show">Edit</button>
<nv-dialog id="edit" aria-labelledby="title"><h2 id="title">Edit profile</h2><input id="name"><form method="dialog"><button id="save" value="saved">Save</button></form></nv-dialog>`;
  const dialog = document.querySelector("nv-dialog");
  const trigger = document.querySelector<HTMLElement>("#trigger");
  const save = document.querySelector<HTMLElement>("#save");
  if (dialog == null || trigger == null || save == null) return log;
  const active = (): string => {
    const element = document.activeElement;
    return element == null ? "none" : element.id || element.localName;
  };
  for (const type of ["beforetoggle", "toggle", "cancel", "close"])
    dialog.addEventListener(type, (event) => {
      const state = event instanceof ToggleEvent ? `:${event.newState}` : "";
      log.push(`${type}${state} open=${String(dialog.open)}`);
    });
  const fired = async (type: string): Promise<unknown> =>
    new Promise((resolve) => {
      dialog.addEventListener(type, resolve, { once: true });
    });
  const step = async (name: string, act: () => void): Promise<void> => {
    log.push(`-- ${name}`);
    const wasOpen = dialog.open;
    const toggled = fired("toggle");
    const closed = fired("close");
    act();
    log.push(`sync open=${String(dialog.open)} active=${active()}`);
    const queued = log.length;
    if (dialog.open !== wasOpen) await toggled;
    if (wasOpen && !dialog.open) await closed;
    await new Promise((resolve) => setTimeout(resolve, 0));
    log.push(
      ...log.splice(queued).toSorted((a, b) => a.localeCompare(b)),
      `later open=${String(dialog.open)} active=${active()} value=${dialog.returnValue}`,
    );
  };
  trigger.focus();
  await step("command", () => {
    trigger.click();
  });
  await step("requestClose", () => {
    dialog.requestClose("asked");
  });
  await step("show", () => {
    dialog.show();
  });
  await step("submit", () => {
    save.click();
  });
  await step("property", () => {
    dialog.open = true;
  });
  await step("close", () => {
    dialog.close("closed");
  });
  await step("reopen", () => {
    dialog.show();
  });
  await step("canceled", () => {
    dialog.addEventListener(
      "cancel",
      (event) => {
        event.preventDefault();
      },
      { once: true },
    );
    dialog.requestClose();
  });
  return log;
}

const { browser, page } = await webPage("dialog.ts");
const app = launch(() => null);

afterAll(async () => {
  await browser.close();
  await app.destroy();
});

const chromium = await page.evaluate(scenario);
const native = await scenario();

it("opens, closes, focuses, and fires events as in Chromium", () => {
  expect(native).toEqual(chromium);
});

it("names the inner dialog from the host's aria-labelledby in Chromium", async () => {
  await page.evaluate(() => {
    document.querySelector("nv-dialog")?.show();
  });
  await expect
    .poll(async () =>
      page.getByRole("dialog", { name: "Edit profile" }).count(),
    )
    .toBe(1);
});
