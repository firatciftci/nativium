import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

function hashed(hash: ReturnType<typeof createHash>, file: string): void {
  if (!existsSync(file)) {
    hash.update(`${file} absent\n`);
    return;
  }
  if (!statSync(file).isDirectory()) {
    hash.update(`${file} file\n`).update(readFileSync(file));
    return;
  }
  hash.update(`${file} directory\n`);
  const names = readdirSync(file).toSorted((left, right) =>
    left.localeCompare(right),
  );
  for (const name of names) hashed(hash, path.join(file, name));
}

function printOf(files: Array<string>, notes: Array<string>): string {
  const hash = createHash("sha256");
  for (const note of notes) hash.update(`${note}\n`);
  for (const file of files) hashed(hash, file);
  return hash.digest("hex");
}

export function didPackage(
  output: string,
  inputs: Array<string>,
  notes: Array<string>,
  build: () => void,
): boolean {
  const stampFile = `${output}.stamp`;
  const wanted = printOf(inputs, notes);
  if (existsSync(stampFile) && existsSync(output)) {
    const stamp = JSON.parse(readFileSync(stampFile, "utf8")) as {
      inputs: string;
      output: string;
    };
    if (stamp.inputs === wanted && stamp.output === printOf([output], []))
      return false;
  }
  rmSync(stampFile, { force: true });
  build();
  writeFileSync(
    stampFile,
    JSON.stringify({ inputs: wanted, output: printOf([output], []) }),
  );
  return true;
}
