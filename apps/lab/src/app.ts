import "@nativium/ui/alert-dialog";
import "@nativium/ui/combobox";
import "@nativium/ui/dialog";
import "@nativium/ui/link-preview";
import "@nativium/ui/menu";
import "@nativium/ui/navigation-bar";
import "@nativium/ui/select";
import "@nativium/ui/popover";
import "@nativium/ui/sheet";
import "@nativium/ui/tooltip";
import busy from "./busy.ts";
import editing from "./editing.ts";
import frames from "./frames.ts";
import graphics from "./graphics.ts";
import markup from "./lab.html?raw";
import { one, stamp } from "./lib/dom.ts";
import media from "./media.ts";
import notes from "./notes.ts";
import peers from "./peers.ts";
import workers from "./workers.ts";

const COUNTRIES = [
  "Argentina",
  "Australia",
  "Austria",
  "Belgium",
  "Brazil",
  "Canada",
  "Chile",
];

export default function lab(body: HTMLElement): () => void {
  body.innerHTML = markup;
  const status = one(body, ".status");
  const act = (action: string): void => {
    status.textContent = `Last action: ${action}`;
  };
  for (const element of body.querySelectorAll<HTMLElement>("[data-action]"))
    element.addEventListener(
      element.localName === "nv-menuitem" ? "select" : "click",
      () => act(element.dataset.action ?? ""),
    );

  let name = "Ada Lovelace";
  const dialog = one<HTMLElement & { open: boolean }>(body, "#edit-profile");
  const draft = one<HTMLInputElement>(body, ".name");
  dialog.addEventListener("beforetoggle", (event) => {
    if (event.newState === "open") draft.value = name;
  });
  one(body, ".save").addEventListener("click", () => {
    name = draft.value;
    one(body, ".profile-name").textContent = `Name: ${name}`;
    act("Saved profile");
    dialog.open = false;
  });
  const alert = one<HTMLElement & { returnValue: string }>(
    body,
    "#delete-account",
  );
  alert.addEventListener("close", () => {
    if (alert.returnValue === "delete") act("Deleted account");
  });

  const snaps = one<HTMLElement & { snapPoint: string | null }>(body, "#snaps");
  snaps.addEventListener("snap", () => {
    one(body, ".snap-at").textContent = `At: ${snaps.snapPoint ?? "148px"}`;
  });

  let isBold = false;
  let size = "medium";
  const formatting = one(body, ".formatting");
  const showFormatting = (): void => {
    formatting.textContent = `Bold: ${isBold ? "on" : "off"}, size: ${size}`;
  };
  const bold = one<HTMLElement & { checked: boolean }>(body, ".bold");
  bold.addEventListener("change", () => {
    isBold = bold.checked;
    showFormatting();
  });
  for (const radio of body.querySelectorAll<HTMLElement>("[data-size]"))
    radio.addEventListener("change", () => {
      size = radio.dataset.size ?? size;
      showFormatting();
    });

  let isExpanded = false;
  const grow = one(body, ".popover-grow");
  grow.addEventListener("click", () => {
    isExpanded = !isExpanded;
    one(body, ".breakdown").hidden = !isExpanded;
    grow.textContent = isExpanded ? "Hide breakdown" : "Show breakdown";
  });

  let city = "";
  let country = "";
  const picked = one(body, ".picked");
  const showPicked = (): void => {
    picked.textContent = `City: ${city === "" ? "none" : city}, country: ${country === "" ? "none" : country}`;
  };
  const trigger = one(body, ".select-trigger");
  const select = one<HTMLElement & { value: string }>(body, "nv-select");
  select.addEventListener("change", () => {
    city = select.value;
    trigger.toggleAttribute("data-placeholder", city === "");
    one(body, ".city-label").textContent = city === "" ? "Pick a city" : city;
    showPicked();
  });
  const input = one<HTMLInputElement>(body, ".combobox-input");
  const combobox = one<HTMLElement & { value: string }>(body, "nv-combobox");
  const suggest = (query: string): void => {
    const options: Array<HTMLElement> = [];
    for (const each of COUNTRIES)
      if (each.toLowerCase().includes(query.toLowerCase())) {
        const option = document.createElement("option");
        option.className = "country-option";
        option.value = each;
        option.textContent = each;
        options.push(option);
      }
    combobox.replaceChildren(
      ...(options.length > 0 ? options : [stamp(body, ".no-countries")]),
    );
  };
  input.addEventListener("input", () => suggest(input.value));
  combobox.addEventListener("change", () => {
    country = combobox.value;
    suggest("");
    showPicked();
  });
  suggest("");

  editing(body);
  peers(body);
  media(body);
  notes(body);
  const stops = [busy(body), workers(body), frames(body), graphics(body)];
  return () => {
    for (const stop of stops) stop();
    body.replaceChildren();
  };
}
