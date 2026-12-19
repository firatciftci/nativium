import type { Page } from "playwright-core";
import { execFileSync } from "node:child_process";
import os from "node:os";
import process from "node:process";
import { chromium } from "playwright-core";
import { INFRA } from "./step-outcome.ts";

const LIMIT = 2000;

function remedy(): string {
  if (process.platform !== "darwin") return "restart the host's audio service";
  const pid = execFileSync("pgrep", ["-x", "coreaudiod"], { encoding: "utf8" })
    .trim()
    .split("\n", 1)[0];
  return `restart coreaudiod by its PID with sudo: sudo kill ${pid}`;
}

async function within<T>(work: Promise<T>, limit: number, late: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => {
          resolve(late);
        }, limit);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function opened(page: Page, kind: string): Promise<string> {
  try {
    return await within(
      page.evaluate(
        async (constraints) => {
          const stream = await navigator.mediaDevices.getUserMedia(constraints);
          for (const track of stream.getTracks()) track.stop();
          return "ok";
        },
        { [kind]: true },
      ),
      LIMIT,
      `gave no answer in ${LIMIT / 1000} s`,
    );
  } catch (error) {
    return `failed: ${String(error)}`;
  }
}

const browser = await chromium.launch({
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    ...process.argv.slice(2),
  ],
});

const answers: Array<string> = [];
const stuck: Array<string> = [];
try {
  for (const kind of ["audio", "video"]) {
    const page = await browser.newPage();
    await page.route("https://media.test/**", async (route) =>
      route.fulfill({ body: "<p>media</p>", contentType: "text/html" }),
    );
    await page.goto("https://media.test/");
    const started = performance.now();
    const answer = await opened(page, kind);
    if (answer === "ok")
      answers.push(`${kind} ${Math.round(performance.now() - started)} ms`);
    else stuck.push(`${kind} ${answer}`);
  }
} finally {
  await within(browser.close(), 5000, undefined);
}
if (stuck.length > 0) {
  process.stdout.write(
    `infrastructure failure: ${os.hostname()} can't open fake media in Chromium: ${stuck.join("; ")}\nremedy: ${remedy()}\n`,
  );
  process.exitCode = INFRA;
} else process.stdout.write(`${answers.join(", ")}\n`);
