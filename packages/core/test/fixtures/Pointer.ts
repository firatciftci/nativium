import { mount, one, show } from "./mount.ts";

export default function Pointer(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<input class="field">',
    '<button class="keep">keep</button>',
    '<button class="suppress">suppress</button>',
    '<button class="cancel">cancel</button>',
    '<div class="pad" role="application" style="height: 40px"></div>',
    '<p class="log"></p>',
    '<p class="at"></p>',
    '<p class="moves"></p>',
  ]);
  const log: Array<string> = [];
  const moves: Array<string> = [];
  let isMouseSuppressed = false;
  const push = (entry: string): void => {
    log.push(entry);
    show(one(body, ".log"), log.join(" "));
  };
  const move = (entry: string): void => {
    moves.push(entry);
    show(one(body, ".moves"), moves.join(" "));
  };
  const record = (event: Event): void => push(`keep:${event.type}`);
  const keep = one(body, ".keep");
  keep.addEventListener("pointerdown", (event) => {
    record(event);
    if (isMouseSuppressed) event.preventDefault();
  });
  for (const type of ["touchstart", "pointerup", "touchend", "mouseup"])
    keep.addEventListener(type, record);
  keep.addEventListener("mousedown", (event) => {
    record(event);
    event.preventDefault();
  });
  keep.addEventListener("click", (event) => {
    record(event);
    show(one(body, ".at"), `${event.clientX},${event.clientY},${event.pageX}`);
  });
  one(body, ".suppress").addEventListener("click", () => {
    isMouseSuppressed = true;
  });
  const cancel = one(body, ".cancel");
  cancel.addEventListener("touchend", (event) => event.preventDefault());
  cancel.addEventListener("click", () => push("cancel:click"));
  const pad = one(body, ".pad");
  pad.addEventListener("pointermove", (event) =>
    move(`${event.pointerType}:${event.clientX},${event.clientY}`),
  );
  pad.addEventListener(
    "touchmove",
    (event) =>
      move(`touch:${event.touches[0]?.clientX},${event.touches.length}`),
    { passive: true },
  );
  pad.addEventListener(
    "touchend",
    (event) =>
      move(`end:${event.touches.length},${event.changedTouches.length}`),
    { passive: true },
  );
  return cleanup;
}
