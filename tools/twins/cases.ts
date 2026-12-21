export type TwinCase = {
  html: string;
  open?: string;
  setup?: string;
  reference?: "browser";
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

export const auditCases: Record<string, TwinCase> = {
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
