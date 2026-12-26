import Hasher from "./hasher.native.ts";
import Lab from "./lab.native.ts";

function platformText(): string {
  const epoch = new Date(0);
  return [
    "cafe\u{301}".normalize("NFC").length,
    "\u{E9}".toUpperCase(),
    "\u{C9}".toLocaleLowerCase("en-US"),
    "a".localeCompare("b"),
    epoch.toLocaleString("en-US", { dateStyle: "short", timeZone: "UTC" }),
    epoch.toDateString().length,
    (1234.5).toLocaleString("en-US"),
    new Intl.PluralRules("en-US").select(1),
    /\u{E9}/iu.test("\u{C9}"),
  ].join(" ");
}

async function hash(values: Array<number>): Promise<string> {
  let progress = 0;
  const stop = Hasher.on("progress", () => {
    progress += 1;
  });
  const digest = await Hasher.digest(new Uint8Array(values));
  stop();
  const order: Array<number> = [];
  const unhear = Hasher.on("progress", ({ done }) => {
    order.push(done);
    if (order.length === 1) Hasher.overtake();
  });
  Hasher.overtake();
  unhear();
  let refused = "allowed";
  try {
    Lab.weigh([]);
  } catch (error) {
    refused = error instanceof Error ? error.name : String(error);
  }
  const many = Array.from({ length: 500 }, (_, index) => index);
  const unoffer = Hasher.on("offered", (offered) => [
    Hasher.sum(many),
    Hasher.sum(offered),
  ]);
  const offered = Hasher.offer(values);
  unoffer();
  return `${Hasher.thread} ${Hasher.sum(values)} ${digest} progress ${progress} order ${order.join(" ")} lab ${refused} offered ${offered.join(" ")} text ${platformText()}`;
}

addEventListener("message", (event: MessageEvent<Array<number>>) => {
  void hash(event.data).then((line) => postMessage(line));
});
