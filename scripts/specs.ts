import { fileURLToPath } from "node:url";
import { writeHostSpecs } from "#cli/specs";

writeHostSpecs(fileURLToPath(new URL("..", import.meta.url)));
