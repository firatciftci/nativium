import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { describe, expect, it } from "vitest";
import type { Area, Item, Snapshot } from "#gaps/shared";
import { CORE } from "#gaps/areas";
import {
  cachedChromium,
  readSnapshot,
  settle,
  staleScope,
  staleSettled,
  versions,
  warned,
  warnedFile,
} from "#gaps/shared";

const handoff = process.env.NATIVIUM_WEB_GAPS;
const areas = Object.keys(CORE) as Array<Area>;

async function probe(
  area: Area,
  items: Array<Item>,
): Promise<Record<string, boolean | null>> {
  return CORE[area](items);
}

function itemsOf(snapshot: Snapshot): Array<Item> {
  return Object.entries(snapshot.items).map(
    ([id, { chromium: _, bcd: __, core: ___, status: ____, ...rest }]) => ({
      id,
      ...rest,
    }),
  );
}

function listed(title: string, ids: Array<string>): string {
  return ids.length === 0 ? "" : `${title} (${ids.length}): ${ids.join(", ")}`;
}

if (handoff == null) {
  it("gives the compiler exactly the snapshots' unsupported items", () => {
    const snapshots = areas
      .map((area) => readSnapshot(area))
      .filter((snapshot) => snapshot != null);
    expect(
      JSON.parse(readFileSync(warnedFile, "utf8")),
      "run pnpm web-gaps to regenerate packages/vite/src/web-support.json",
    ).toEqual(warned(snapshots));
  });

  describe.each(areas)("the %s snapshot", (area) => {
    const snapshot = readSnapshot(area);
    const stale = "run pnpm web-gaps to regenerate it";

    it("exists", () => {
      expect(snapshot, `there is no ${area} snapshot: ${stale}`).not.toBeNull();
    });

    it("was made from the pinned Chromium, webref, and BCD", () => {
      expect(snapshot?.versions, stale).toEqual(versions(area));
    });

    it("matches what the core supports today", async () => {
      if (snapshot == null) return;
      const core = await probe(area, itemsOf(snapshot));
      const gained: Array<string> = [];
      const lost: Array<string> = [];
      const removed: Array<string> = [];
      for (const [id, entry] of Object.entries(snapshot.items)) {
        const now = core[id] ?? null;
        if (now === entry.core) continue;
        if (now === true) gained.push(id);
        else if (entry.chromium) lost.push(id);
        else removed.push(id);
      }
      expect(
        [
          listed(`The core now supports these, so ${stale}`, gained),
          listed("Regressions: the core no longer supports these", lost),
          listed(`The core dropped these extras, so ${stale}`, removed),
        ]
          .filter((line) => line !== "")
          .join("\n"),
      ).toBe("");
    }, 180_000);

    it("matches the cached Chromium side", () => {
      const raw = cachedChromium(area);
      if (snapshot == null || raw == null) return;
      const cached = settle(area, raw);
      const differs = cached.items
        .filter((item, index) => {
          const entry = snapshot.items[item.id];
          return entry != null && entry.chromium !== cached.chromium[index];
        })
        .map((item) => item.id);
      expect(
        listed(`Chromium differs from the snapshot, so ${stale}`, differs),
      ).toBe("");
    });

    it("has no extras: nothing the core has that Chromium doesn't ship", () => {
      if (snapshot == null) return;
      expect(
        Object.entries(snapshot.items)
          .filter(([, entry]) => entry.status === "extra")
          .map(([id]) => id),
      ).toEqual([]);
    });

    it("has no stale scope entries", () => {
      if (snapshot == null) return;
      expect(staleScope(area, snapshot)).toEqual([]);
    });

    it("settles only real disagreements", () => {
      const raw = cachedChromium(area);
      if (raw == null) return;
      expect(staleSettled(area, raw)).toEqual([]);
    });
  });
} else
  it("probes the core for pnpm web-gaps", async () => {
    const plan = JSON.parse(readFileSync(handoff, "utf8")) as Partial<
      Record<Area, Array<Item>>
    >;
    const out: Partial<Record<Area, Record<string, boolean | null>>> = {};
    for (const area of areas) out[area] = await probe(area, plan[area] ?? []);
    writeFileSync(`${handoff}.core.json`, JSON.stringify(out));
  }, 300_000);
