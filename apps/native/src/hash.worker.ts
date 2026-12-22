import Hasher from "./hasher.native.ts";
import Lab from "./lab.native.ts";

async function hash(values: Array<number>): Promise<string> {
  let progress = 0;
  const stop = Hasher.on("progress", () => {
    progress += 1;
  });
  const digest = await Hasher.digest(new Uint8Array(values));
  stop();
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
  return `${Hasher.thread} ${Hasher.sum(values)} ${digest} progress ${progress} lab ${refused} offered ${offered.join(" ")}`;
}

addEventListener("message", (event: MessageEvent<Array<number>>) => {
  void hash(event.data).then((line) => postMessage(line));
});
