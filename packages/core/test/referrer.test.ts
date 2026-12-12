import { expect, it } from "vitest";
import { installWindow } from "#dom/window";
import { clientPolicy } from "#web/fetch";
import { render } from "@sveltenative/core/headless";
import Dialogs from "./fixtures/Dialogs.svelte";

function meta(content: string): void {
  const element = document.createElement("meta");
  element.setAttribute("name", "Referrer");
  element.setAttribute("content", content);
  document.head.append(element);
}

it("takes the document's referrer policy from the last valid meta element", async () => {
  const app = render(Dialogs, { viewport: { width: 390, height: 844 } });
  installWindow();
  expect(clientPolicy.read()).toBe("");
  meta(" Never ");
  expect(clientPolicy.read()).toBe("no-referrer");
  meta("bogus");
  expect(clientPolicy.read()).toBe("no-referrer");
  meta("origin-when-crossorigin");
  expect(clientPolicy.read()).toBe("origin-when-cross-origin");
  meta("same-origin");
  expect(clientPolicy.read()).toBe("same-origin");
  await app.destroy();
});
