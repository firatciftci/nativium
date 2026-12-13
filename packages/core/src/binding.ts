import { createRequire } from "node:module";
import { platform } from "./platform.ts";

const name = `@nativium/core-${platform}`;

function load(): unknown {
  try {
    return createRequire(import.meta.url)(name);
  } catch (error) {
    throw new Error(
      `Couldn't load ${name} because Nativium has no prebuilt core for ${platform}`,
      { cause: error },
    );
  }
}

export const binding = load();
