export type TwinCase = {
  html: string;
  open?: string;
  setup?: string;
  reference?: "browser";
  only?: "ios";
  tap?: string;
  androidTap?: string;
  androidDialog?: string;
  until?: string;
};

const PAGE = `<style>body { margin: 0; font-family: system-ui; } main { padding: calc(16px + env(safe-area-inset-top)) 16px 16px; display: flex; flex-direction: column; align-items: start; gap: 16px; } h1 { margin: 0; }</style>`;

export const twinCases: Record<string, TwinCase> = {
  dialog: {
    html: `${PAGE}<main><h1>Twins</h1><button>Edit</button></main>
<nv-dialog aria-labelledby="title" style="padding: 24px"><h2 id="title">Edit profile</h2><input placeholder="Name"><button>Save</button></nv-dialog>`,
    open: `document.querySelector("nv-dialog").open = true`,
  },
  menu: {
    html: `${PAGE}<main><h1>Twins</h1><button id="options">Options</button>
<nv-menu for="options"><nv-menuitem>Profile</nv-menuitem><nv-menuitem>Billing</nv-menuitem></nv-menu></main>`,
    open: `document.querySelector("nv-menu").open = true`,
    tap: "Options",
    until: "Profile",
  },
  "navigation-bar": {
    html: `<style>body { margin: 0; font-family: system-ui; } main { padding: calc(16px + env(safe-area-inset-top)) 16px 16px; }</style><nv-navigation-bar heading="Inbox" subheading="3 unread"><nv-bar-item slot="leading" symbol="pencil">Edit</nv-bar-item><nv-bar-item symbol="square.and.pencil">Compose</nv-bar-item></nv-navigation-bar><main>Mail</main>`,
  },
};

const FORM = `<style>body { margin: 0; font-family: system-ui; } main { padding: calc(16px + env(safe-area-inset-top)) 16px 16px; display: flex; flex-direction: column; align-items: start; gap: 16px; }</style>`;

function audit(
  html: string,
  extra: Omit<TwinCase, "html" | "reference"> = {},
): TwinCase {
  return {
    html: `${FORM}<main>${html}</main>`,
    reference: "browser",
    ...extra,
  };
}

const CONTROLS = `<div><button>Edit</button> <button disabled>Locked</button> <button type="submit">Send</button> <button type="submit" disabled>Sent</button></div>
<div><button style="background: rgb(0, 128, 0); color: white; padding: 8px 16px; border-radius: 8px">Styled</button> <button style="border: 2px solid rgb(255, 0, 0)">Framed</button> <button style="font-size: 20px">Large</button></div>
<div><input type="checkbox" switch checked aria-label="On"> <input type="checkbox" switch aria-label="Off"></div>
<div><input type="checkbox" switch checked disabled aria-label="Stuck on"> <input type="checkbox" switch disabled aria-label="Stuck off"></div>
<input type="checkbox" switch checked aria-label="Red" style="accent-color: rgb(255, 0, 0); width: 100px; height: 50px">
<progress value="0.4" aria-label="Upload"></progress><progress value="0.7" aria-label="Styled bar" style="accent-color: rgb(255, 0, 0); height: 30px"></progress>
<div><meter value="0.6" aria-label="Good"></meter> <meter value="0.6" low="0.7" high="0.8" optimum="0.9" aria-label="Poor"></meter> <meter value="0.75" low="0.7" high="0.8" optimum="0.9" aria-label="Fair"></meter> <meter value="0.85" low="0.7" high="0.8" optimum="0.9" aria-label="Best"></meter></div>`;

const FIELDS = `<div><input aria-label="Empty"> <input placeholder="Name" aria-label="Hint"></div>
<div><input value="Words" aria-label="Filled"> <input value="Words" disabled aria-label="Locked"></div>
<div><input type="search" value="Words" aria-label="Find"> <input type="search" placeholder="Find" aria-label="Find hint"></div>
<div><textarea aria-label="Notes">Words</textarea> <textarea disabled aria-label="Locked notes">Words</textarea></div>
<div><input value="Words" aria-label="Styled" size="8" style="background: rgb(255, 236, 179); color: black"> <input value="Words" aria-label="Rounded" size="8" style="border: 2px solid red; border-radius: 8px; padding: 8px"> <input value="Words" aria-label="Large" size="4" style="font-size: 17px"></div>
<div><input type="checkbox" aria-label="Clear"> <input type="checkbox" checked aria-label="Checked"> <input type="checkbox" disabled aria-label="Clear off"> <input type="checkbox" checked disabled aria-label="Checked off"> <input type="checkbox" checked aria-label="Red" style="accent-color: rgb(255, 0, 0)"> <input type="checkbox" checked aria-label="Big" style="width: 32px; height: 32px"></div>
<div><input type="radio" aria-label="Open"> <input type="radio" checked aria-label="Chosen"> <input type="radio" disabled aria-label="Open off"> <input type="radio" checked disabled aria-label="Chosen off"> <input type="radio" checked aria-label="Red dot" style="accent-color: rgb(255, 0, 0)"></div>
<div><select aria-label="Size"><option>Small</option><option>Larger one</option></select> <select disabled aria-label="Fixed size"><option>Small</option><option>Larger one</option></select> <select aria-label="Tinted size" style="background: rgb(255, 236, 179); color: black"><option>Small</option></select> <select aria-label="Tall size" style="height: 40px; font-size: 17px"><option>Small</option></select></div>
<div><input type="range" aria-label="Volume"> <input type="range" value="30" disabled aria-label="Fixed volume"></div>
<div><input type="range" value="80" aria-label="Red volume" style="accent-color: rgb(255, 0, 0)"> <input type="color" value="#3366ff" aria-label="Tint"> <input type="color" value="#3366ff" disabled aria-label="Fixed tint"> <input type="color" value="#3366ff" aria-label="Square tint" style="border-radius: 4px"></div>
<input type="file" aria-label="Photo">`;

export const auditCases: Record<string, TwinCase> = {
  controls: audit(CONTROLS, { only: "ios" }),
  "controls-dark": audit(
    `<style>:root { color-scheme: dark; background: black; }</style>${CONTROLS}`,
    { only: "ios" },
  ),
  fields: audit(FIELDS, { only: "ios" }),
  "fields-dark": audit(
    `<style>:root { color-scheme: dark; background: black; }</style>${FIELDS}`,
    { only: "ios" },
  ),
  switch: audit(
    `<label><input type="checkbox" switch checked> Wi-Fi</label><label><input type="checkbox" checked> Remember me</label>`,
  ),
  select: audit(
    `<select aria-label="Size"><option>Small</option><option>Large</option></select>`,
    { tap: "Size", until: "Large" },
  ),
  date: audit(`<input type="date" aria-label="Day" value="2026-12-17">`, {
    tap: "Day",
  }),
  time: audit(`<input type="time" aria-label="Alarm" value="09:30">`, {
    tap: "Alarm",
  }),
  color: audit(`<input type="color" aria-label="Tint" value="#3366ff">`, {
    tap: "Tint",
    until: "dismiss popup",
    androidTap: "#3366FF",
  }),
  file: audit(`<input type="file" aria-label="Photo">`, {
    tap: "Photo",
    androidDialog: ".permissioncontroller",
  }),
  progress: audit(
    `<progress value="0.4" aria-label="Upload"></progress><progress aria-label="Waiting"></progress><meter value="0.6" aria-label="Storage"></meter>`,
  ),
  "select-removed": audit(
    `<select aria-label="Size"><option>Small</option><option>Large</option></select>`,
    {
      tap: "Size",
      until: "Removed",
      setup: `const select = document.querySelector("select"); select.addEventListener("focus", () => setTimeout(() => select.replaceWith(Object.assign(document.createElement("p"), { textContent: "Removed" })), 800), { once: true })`,
    },
  ),
  details: audit(
    `<details><summary>More</summary><p>Hidden text</p></details>`,
    { tap: "More" },
  ),
  "html-dialog": audit(
    `<button>Open</button><dialog><p>Saved</p><form method="dialog"><button>OK</button></form></dialog>`,
    { open: `document.querySelector("dialog").showModal()` },
  ),
  "html-popover": audit(
    `<button popovertarget="tip">Info</button><div id="tip" popover>Popover text</div>`,
    { open: `document.querySelector("[popover]").showPopover()` },
  ),
};
