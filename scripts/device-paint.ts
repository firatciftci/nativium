import type { Page } from "playwright-core";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import type { Op } from "#core/dev/protocol";
import { ahem } from "#oracle/ahem";
import type { Dev } from "./device.ts";
import { adbPath, emulator, prepareChrome, releaseChrome } from "./adb.ts";
import {
  isEventually,
  LAB_READY,
  screenshot,
  startDev,
  target,
} from "./device.ts";
import { isEveryProbeRight, measuredProbes } from "./paint-probes.ts";
import { leased, simctl } from "./simctl.ts";

type Rect = { x: number; y: number; width: number; height: number };
type Bitmap = { data: Buffer; width: number; height: number };
type Shot = {
  png: Buffer;
  visible?: Buffer;
  dpr: number;
  width: number;
  probes: Array<Rect>;
  lacking: Array<[number, string]>;
  emulated: Array<[number, number, string]>;
  android: Array<[number, number, string]>;
  safari: Array<number>;
  hit?: string;
  toasted?: string;
  composited?: Buffer;
  covered?: Buffer;
  promoted?: number;
  returned?: number;
  scene?: Rect;
  panned?: [number, number];
  typed?: [number, number, number];
  cue?: Buffer;
  turned?: number;
  hidden?: Record<string, number>;
  sought?: Record<string, [number, number]>;
};

const root = path.resolve(import.meta.dirname, "..");
const lab = path.join(root, "apps/lab");
const adb = adbPath();
const serial =
  process.env.ANDROID_SERIAL == null
    ? undefined
    : emulator(process.env.ANDROID_SERIAL);
const udid = leased(process.env.SN_SIMULATOR_UDID);
if (serial == null && udid == null)
  throw new Error(
    "run this through pnpm device so that ANDROID_SERIAL or SN_SIMULATOR_UDID names the device",
  );
const platform = serial == null ? "ios" : "android";
const CHROME = "com.android.chrome";
const TURNED =
  "data:image/jpeg;base64,/9j/4QC8RXhpZgAASUkqAAgAAAAGABIBAwABAAAABgAAABoBBQABAAAAVgAAABsBBQABAAAAXgAAACgBAwABAAAAAgAAABMCAwABAAAAAQAAAGmHBAABAAAAZgAAAAAAAAA4YwAA6AMAADhjAADoAwAABgAAkAcABAAAADAyMTABkQcABAAAAAECAwAAoAcABAAAADAxMDABoAMAAQAAAP//AAACoAQAAQAAABAAAAADoAQAAQAAAAgAAAAAAAAA/+IB8ElDQ19QUk9GSUxFAAEBAAAB4GxjbXMEIAAAbW50clJHQiBYWVogB+IAAwAUAAkADgAdYWNzcE1TRlQAAAAAc2F3c2N0cmwAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1oYW5keem/Vlo+AbaDI4VVRvdPqgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKZGVzYwAAAPwAAAAkY3BydAAAASAAAAAid3RwdAAAAUQAAAAUY2hhZAAAAVgAAAAsclhZWgAAAYQAAAAUZ1hZWgAAAZgAAAAUYlhZWgAAAawAAAAUclRSQwAAAcAAAAAgZ1RSQwAAAcAAAAAgYlRSQwAAAcAAAAAgbWx1YwAAAAAAAAABAAAADGVuVVMAAAAIAAAAHABzAFIARwBCbWx1YwAAAAAAAAABAAAADGVuVVMAAAAGAAAAHABDAEMAMAAAWFlaIAAAAAAAAPbWAAEAAAAA0y1zZjMyAAAAAAABDD8AAAXd///zJgAAB5AAAP2S///7of///aIAAAPcAADAcVhZWiAAAAAAAABvoAAAOPIAAAOPWFlaIAAAAAAAAGKWAAC3iQAAGNpYWVogAAAAAAAAJKAAAA+FAAC2xHBhcmEAAAAAAAMAAAACZmkAAPKnAAANWQAAE9AAAApb/9sAQwABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/9sAQwEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/8AAEQgACAAQAwERAAIRAQMRAf/EABQAAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAACwkK/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AF9Kdv4EOVQGvv//Z";

const AHEM = `data:font/ttf;base64,${Buffer.from(ahem()).toString("base64")}`;

const PROBES = `<style>
@font-face { font-family: sn-ahem; src: url("${AHEM}"); }
#sn-paint * { box-sizing: content-box; }
.g { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px; align-items: flex-start; }
.probe { width: 100px; padding: 7px 4px; border: 3px solid rgb(30 60 200); background: rgb(250 220 220); }
b { display: block; height: 14px; margin-bottom: 2px; background: rgb(40 40 40); }
.thin b { height: 10.3px; margin-bottom: 0.7px; }
.nudge { margin-top: 0.4px; }
.odd b { height: 5.1px; margin-bottom: 1.9px; }
.cols { width: 300px; columns: 3; column-gap: 8px; height: 70px; padding: 0; border: 0; background: none; }
.frag { padding: 4px; border: 3px solid rgb(30 60 200); background: rgb(250 220 220); }
.lines { font: 16px/22px sans-serif; color: transparent; padding-left: 4.3px; }
.lines span { background: rgb(40 40 40); border: 3px solid rgb(30 200 60); }
.flex { display: flex; flex-direction: column; gap: 3px; }
.flex b { height: 20px; margin: 0; }
.cols table { width: 80px; border-collapse: separate; border-spacing: 2.66667px; background: rgb(220 220 220); }
.cols td { height: 25px; padding: 0; background: rgb(200 60 60); }
.cols .collapsed { border-collapse: collapse; border: 3px solid rgb(30 60 200); margin-left: 0.4px; }
.cols.short { height: 44px; }
.collapsed td { height: 14px; border: 1px solid rgb(30 200 60); }
.sub { display: grid; grid-template-columns: 1fr 2fr 1.5fr; grid-template-rows: auto auto; gap: 2.3px; }
.sub > div { grid-column: 1 / 4; grid-row: span 2; display: grid; grid-template-columns: subgrid; grid-template-rows: subgrid; padding: 1.7px; background: rgb(220 220 220); }
.sub b { margin: 0; height: 9.4px; }
.sub b:nth-child(2) { grid-row: 2; grid-column: 2 / 4; height: 6.3px; background: rgb(30 60 200); }
.collapsed .wide { border: 4px solid rgb(40 40 40); }
.g > :nth-child(n+5) { order: 1; }
.g > .list { order: 0; margin: 0; list-style: disc outside; font: 16px/20px sans-serif; }
.list li { background: rgb(40 40 40); margin-bottom: 2px; }
.list li::marker { color: transparent; }
.list .dark { color-scheme: dark; background: Canvas; border-top: 4px solid CanvasText; }
.marks { font: 16px/20px sans-serif; margin: 0; list-style: disc inside; color: rgb(30 60 200); }
.marks .circle { list-style-type: circle; }
.marks .square { list-style-type: square; }
.marks i { display: inline-block; width: 12px; height: 10px; background: rgb(40 40 40); }
.g > ul.marks { order: 0; }
.g > .lines { order: 2; }
.g > details.marks { order: 3; }
.g > .lines ~ .cols { order: 4; }
.g > .lines ~ .cols ~ .cols { order: 5; }
.g > .sub { position: absolute; top: 358px; left: 360px; width: 24px; }
.g > .smil { position: absolute; top: 406px; left: 360px; width: 24px; height: 24px; }
.smil svg { display: block; }
.g > .mp { position: absolute; top: 454px; left: 360px; width: 24px; height: 24px; background: rgb(220 220 220); }
.mp i { position: absolute; width: 8px; height: 4px; background: rgb(30 60 200); offset-path: path("M2 2 L20 2 L20 20"); offset-distance: 26px; }
.mp b { position: absolute; width: 6px; height: 6px; background: rgb(40 40 40); offset-path: ray(180deg); offset-distance: 6px; offset-rotate: 0deg; }
.g > .scrolled { order: 1; width: 60px; padding: 2px; border: 0; background: none; font: 16px/20px sans-serif; }
.carousel { display: flex; width: 60px; height: 24px; overflow: auto; scrollbar-width: none; scroll-marker-group: after; }
.carousel > b { flex: none; width: 40px; height: 24px; margin: 0; }
.carousel::scroll-marker-group { display: flex; gap: 2px; height: 13px; margin-top: 2px; }
.carousel > b::scroll-marker { content: ""; width: 9px; height: 9px; border: 2px solid rgb(30 60 200); background: rgb(250 220 220); }
.carousel > b::scroll-marker:target-current { background: rgb(40 40 40); }
.carousel::scroll-button(left), .carousel::scroll-button(right) { content: ""; appearance: none; width: 18px; height: 12px; padding: 0; border: 2px solid rgb(30 200 60); background: rgb(40 40 40); }
.carousel::scroll-button(*):disabled { background: rgb(220 220 220); }
.g > .paged { order: 4; width: 60px; padding: 2px; border: 0; background: none; }
.pages { width: 60px; height: 20px; columns: 2; column-gap: 4px; column-fill: auto; overflow: auto; scrollbar-width: none; scroll-marker-group: after; }
.pages i { display: block; height: 20px; background: rgb(40 40 40); }
.pages::scroll-marker-group { display: flex; gap: 2px; height: 11px; margin-top: 2px; }
.pages::column::scroll-marker { content: ""; width: 7px; height: 7px; border: 2px solid rgb(30 60 200); background: rgb(250 220 220); }
.pages::column::scroll-marker:target-current { background: rgb(40 40 40); }
.g > .spilled { order: 4; width: 60px; padding: 2px; border: 0; background: none; }
.spilled p { margin: 0; height: 4px; font-size: 0; line-height: 0; }
.spilled i { display: inline-block; width: 28px; height: 30px; vertical-align: top; background: rgb(40 40 40); }
.spilled .scroller { height: 26px; overflow: auto; scrollbar-width: none; background: rgb(250 220 220); font-size: 0; line-height: 0; }
.spilled .scroller div { height: 60px; padding-left: 16px; }
.spilled .scroller i { width: 30px; height: 12px; background: rgb(30 60 200); }
.g > .small { order: 5; width: 30px; height: 20px; }
.grad { padding: 0; border: 0; background: linear-gradient(rgb(200 30 30), rgb(30 30 200)); }
.grad.across { background: linear-gradient(to right, rgb(200 30 30), rgb(30 200 60)); }
.grad.boxed { padding: 3px; border: 3px solid rgb(30 60 200); height: 8px; }
.grad.stops { background: linear-gradient(rgb(40 40 40) 0 30%, rgb(250 220 220) 30% 70%, rgb(30 60 200) 70%); }
.small.change { padding: 3px; height: 8px; border-color: rgb(30 60 200) rgb(30 60 200) rgb(200 30 30); }
.small.change b { height: 6px; margin: 0; }
.vmarks { display: flex; gap: 4px; width: auto; height: 52px; padding: 4px; }
.marks.vertical { writing-mode: vertical-rl; padding: 0; font: 14px/18px sans-serif; }
.marks.vertical.lr { writing-mode: vertical-lr; font: 15px/20px sans-serif; }
.marks.vertical.outside { list-style-position: outside; padding-top: 20px; }
.lines.clone { width: 80px; font: 12px/15px sans-serif; }
.lines.clone span { box-decoration-break: clone; -webkit-box-decoration-break: clone; border-radius: 4px; padding: 1px 3px; }
.g > .vmarks, .g > .clone { order: 4; }
.g > .anch { order: 5; position: relative; width: 60px; height: 40px; padding: 0; border: 0; }
.anch i { display: block; anchor-name: --probe; width: 16px; height: 10px; margin: 24px 0 0 20px; background: rgb(40 40 40); }
.anch b { position: absolute; position-anchor: --probe; position-area: bottom; width: 12px; height: 12px; margin: 0; background: rgb(30 60 200); position-try-fallbacks: flip-block; }
.anch s { position: absolute; position-anchor: --probe; left: anchor(right); top: anchor(top); width: 10px; height: 6px; background: rgb(30 200 60); }
details.marks[open] { anchor-name: --opened; }
.g > .shade { position: absolute; position-anchor: --opened; top: anchor(bottom); width: 100px; height: 52px; margin-top: 6px; padding: 0; border: 0; background: white; }
.shade.near { right: anchor(right); }
.shade.far { right: calc(anchor(right) + 106px); }
.shade i { display: block; width: 40px; height: 16px; margin: 16px 0 0 30px; border-radius: 6px; background: rgb(250 220 220 / 0.5); }
.shade.near i { box-shadow: 0 1px 2px rgb(0 0 0 / 0.5), 0 2px 6px 1px rgb(30 60 200 / 0.4); }
.shade.far i { box-shadow: 0 3px 10px rgb(0 0 0 / 0.3), 0 6px 24px 2px rgb(0 0 0 / 0.45); }
:root { view-transition-name: none; }
.g > .vt { position: absolute; top: 0; left: 20px; width: 40px; height: 12px; padding: 0; border: 0; border-radius: 3px; box-shadow: inset 0 0 0 1px rgb(30 60 200); view-transition-name: sn-frame; view-transition-group: contain; }
.vt b { position: absolute; left: 1px; top: 1px; width: 8px; height: 5px; margin: 0; background: rgb(40 40 40); view-transition-name: sn-probe; }
.vt b.moved { left: 24px; top: 4px; width: 14px; height: 7px; background: rgb(30 60 200); }
.g > .svt { position: absolute; top: 0; left: 66px; width: 40px; height: 8px; padding: 1px; border-radius: 3px; }
.svt b { position: absolute; left: 3px; top: 3px; width: 8px; height: 5px; margin: 0; background: rgb(40 40 40); }
.svt b.moved { left: 26px; top: 3px; width: 14px; height: 7px; background: rgb(30 200 60); }
.g > .live { position: absolute; top: 34px; left: 238px; width: 40px; height: 12px; padding: 0; border: 0; background: rgb(250 220 220); view-transition-name: sn-live; }
.live b { position: absolute; left: 2px; top: 2px; width: 10px; height: 8px; margin: 0; background: rgb(40 40 40); }
.live b.moved { left: 28px; }
.live i { position: absolute; left: 16px; top: 2px; width: 8px; height: 8px; background: rgb(200 30 30); }
.live i.shown { background: rgb(30 200 60); }
::view-transition-old(sn-live) { animation: none; opacity: 0; }
::view-transition-new(sn-live) { animation: none; }
.g > .cliprect { position: absolute; top: 0; left: 358px; width: 30px; height: 30px; padding: 0; border: 0; }
.cliprect b { position: absolute; left: 2.4px; top: 3.3px; width: 30px; height: 22px; margin: 0; background: rgb(40 40 40); clip: rect(3px, 25px, 17px, 4px); }
.cliprect i { position: absolute; left: 10px; top: 10px; width: 30px; height: 20px; background: rgb(30 60 200); z-index: 2; }
.cliprect u { position: absolute; left: 14px; top: 12px; width: 14px; height: 14px; background: rgb(200 30 30); z-index: 1; }
.g > .shut { position: absolute; top: 0; left: 160px; width: 30px; height: 12px; padding: 0; border: 0; overflow: hidden; }
.shut b { height: 12px; margin: 0; background: rgb(200 30 30); }
.shut b + b { background: rgb(30 200 60); }
.g > .scoped { position: absolute; top: 0; left: 200px; width: 30px; height: 12px; padding: 0; border: 0; background: rgb(200 30 30); }
.scoped b { height: 4px; margin: 0; }
@scope (.scoped) to (.stop) { b { background: rgb(30 200 60); } }
.scoped .stop b { background: rgb(40 40 40); }
.g > .imaged { position: absolute; top: 0; left: 238px; width: 42px; height: 30px; padding: 0; border: 0; }
.imaged i { position: absolute; left: 1px; top: 1px; width: 12px; height: 8px; border: 4px solid rgb(40 40 40); border-image: linear-gradient(90deg, rgb(200 30 30) 50%, rgb(30 60 200) 50%) 8 fill / 1 / 1px stretch; }
.imaged u { position: absolute; left: 24px; top: 2px; width: 8px; height: 10px; border: 4px solid rgb(40 40 40); border-image: url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAGCAIAAABvrngfAAAAOUlEQVR4nG3IMREAIBADwYigTo2ICEMEwk4ODmD4+jM3KVbY2Ca/4KCGTjVrCNRSPXfrbq2MldHQA3ehK63fIpy0AAAAAElFTkSuQmCC") 2 / 4px / 0 round space; }
.imaged s { position: absolute; left: 2px; top: 22px; width: 30px; height: 2px; border: 3px solid rgb(40 40 40); border-image: url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAGCAIAAABvrngfAAAAOUlEQVR4nG3IMREAIBADwYigTo2ICEMEwk4ODmD4+jM3KVbY2Ca/4KCGTjVrCNRSPXfrbq2MldHQA3ehK63fIpy0AAAAAElFTkSuQmCC") 2 fill repeat; }
.g > .imported { position: absolute; top: 0; left: 120px; width: 30px; height: 12px; padding: 0; border: 0; background: rgb(200 30 30); }
.g > .smoothed { position: absolute; top: 0; left: 284px; width: 30px; height: 12px; padding: 0; border: 0; overflow: auto; scrollbar-width: none; scroll-behavior: smooth; }
.smoothed b { height: 12px; margin: 0; background: rgb(200 30 30); }
.smoothed b + b { background: rgb(30 200 60); }
.g > .target { position: absolute; top: 0; left: 320px; width: 30px; height: 12px; padding: 0; border: 0; background: rgb(250 220 220); }
.target b { width: 20px; height: 12px; margin: 0; scroll-margin-top: 10000px; background: rgb(200 30 30); }
.target b:target { background: rgb(30 200 60); }
.g > .target:has(:target) { background: rgb(30 60 200); }
.g > .crisp { position: absolute; top: 502px; left: 360px; width: 24px; height: 24px; padding: 0; border: 0; background: none; }
.crisp svg { display: block; }
.g > .pix { position: absolute; top: 552px; left: 360px; width: 24px; height: 32px; padding: 0; border: 0; background: none; image-rendering: pixelated; }
.pix img { position: absolute; left: 0; top: 0; width: 16px; height: 16px; }
.pix i { position: absolute; left: 0; top: 16px; width: 16px; height: 16px; background: url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4zwAEIOI/kAAAG/ID/VxhF44AAAAASUVORK5CYII=") 0 0 / 16px 16px; }
.pix b { position: absolute; left: 16px; top: 0; width: 8px; height: 32px; margin: 0; background: linear-gradient(rgb(200 30 30), rgb(30 60 200)), rgb(30 200 60); background-blend-mode: multiply; }
.g > .ocm { position: absolute; top: 600px; left: 360px; width: 30px; height: 44px; padding: 0; border: 0; background: none; }
.ocm i { position: absolute; left: 8px; top: 8px; width: 8px; height: 8px; overflow: clip; overflow-clip-margin: 8px; border-radius: 6px; background: rgb(30 60 200); }
.ocm i b { width: 28px; height: 28px; margin: -10px; background: rgb(200 30 30); }
.ocm u { position: absolute; left: 7px; top: 30px; width: 16px; height: 8px; overflow-x: clip; background: rgb(30 60 200); }
.ocm u b { width: 28px; height: 12px; margin: -2px -6px; background: rgb(30 200 60); }
.g > .lsi { position: absolute; top: 652px; left: 360px; width: 30px; height: 40px; padding: 0; border: 0; background: none; }
.lsi ul { margin: 0; padding: 0 0 0 8px; font: 16px/18px sans-serif; list-style: inside url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAGCAIAAAB1kpiRAAAAEUlEQVR4nGM4ISeHBzEMXmkATQw88XC6frEAAAAASUVORK5CYII="); }
.lsi li { height: 18px; }
.g > .bga { position: absolute; top: 100px; left: 360px; width: 30px; height: 24px; padding: 0; border: 0; background: none; display: flex; gap: 2px; }
.bga i { width: 12px; height: 24px; background: linear-gradient(90deg, rgb(200 30 30) 0 364px, rgb(30 60 200) 364px 368px, rgb(30 200 60) 368px) fixed; }
.bga u { width: 12px; height: 20px; border: 2px solid rgb(40 40 40); overflow: auto; scrollbar-width: none; background: linear-gradient(rgb(200 30 30) 0 16px, rgb(30 60 200) 16px 30px, rgb(30 200 60) 30px) local; }
.bga u b { height: 60px; margin: 0; background: none; }
.g > .ior { position: absolute; top: 128px; left: 360px; width: 24px; height: 32px; padding: 0; border: 0; background: none; display: flex; flex-wrap: wrap; align-content: flex-start; image-rendering: pixelated; }
.ior img { display: block; }
.ior .n { image-orientation: none; }
.ior i, .ior s { background: url("${TURNED}") no-repeat; }
.ior i { width: 8px; height: 16px; }
.ior s { width: 16px; height: 8px; image-orientation: none; }
.g > .gio { position: absolute; top: 168px; left: 360px; width: 24px; height: 40px; padding: 0; border: 0; background: none; display: flex; flex-wrap: wrap; align-content: flex-start; align-items: flex-start; font-size: 0; line-height: 0; image-rendering: pixelated; }
.gio b::before { content: url("${TURNED}"); }
.gio .n { image-orientation: none; }
.gio u { content: url("${TURNED}"); }
.g > .zm { position: absolute; top: 216px; left: 360px; width: 24px; height: 32px; padding: 0; border: 0; background: none; }
.zm i { display: block; zoom: 2; width: 10px; height: 6px; border: 1px solid rgb(30 60 200); background: rgb(200 30 30); }
.zm b { display: block; zoom: 1.5; width: 8px; height: 4px; margin: 1px; background: rgb(30 200 60); box-shadow: 1px 1px rgb(30 60 200); }
.g > .fl { position: absolute; top: 256px; left: 356px; width: 32px; height: 40px; padding: 0; border: 0; background: none; font: 10px/14px sans-serif; color: transparent; }
.fl p { margin: 0; }
.fl p::first-line { font-size: 14px; background: rgb(40 40 40); }
.g > .top { position: absolute; top: 408px; left: 123px; width: 24px; height: 40px; padding: 0; border: 0; }
.top [popover], .top dialog { position: absolute; inset: auto; width: 24px; height: 8px; margin: 0; padding: 0; border: 0; background: rgb(30 60 200); }
.top dialog::backdrop { background: rgb(40 40 40 / 0.5); }
.g > .bio { position: absolute; top: 34px; left: 360px; width: 24px; height: 40px; padding: 0; border: 0; background: none; image-rendering: pixelated; image-orientation: none; }
.bio i { display: block; width: 8px; height: 0; border: 4px solid; border-image: url("${TURNED}") 4 fill / 4px stretch; }
.bio u { display: block; margin-top: 2px; width: 16px; height: 8px; background: rgb(30 60 200); mask: url("${TURNED}") 0 0 / 100% 100% no-repeat luminance; }
.g > .rb { position: absolute; top: 606px; left: 314px; width: 40px; height: 54px; padding: 0; border: 0; background: none; font: 10px/16px sn-ahem; color: rgb(40 40 40); }
.rb ruby { background: rgb(30 200 60); }
.rb rt { color: rgb(30 60 200); background: rgb(250 220 220); }
.rb .under { ruby-position: under; }
.g > .il { position: absolute; top: 507px; left: 306px; width: 40px; height: 34px; padding: 0; border: 0; background: none; font: 10px/10px sn-ahem; color: rgb(40 40 40); }
.il::first-letter { initial-letter: 2; color: rgb(30 60 200); background: rgb(250 220 220); }
.g > .cs { position: absolute; top: 105px; left: 124px; width: 108px; height: 26px; padding: 0; border: 0; background: none; display: grid; grid-template-columns: repeat(4, 24px); grid-auto-rows: 26px; gap: 4px; }
.cs > * { box-sizing: border-box; background: rgb(30 200 60); border-radius: 8px; }
.cs .squircle { corner-shape: squircle; border: 3px solid rgb(30 60 200); }
.cs .bevel { corner-shape: bevel; border: 3px dotted rgb(30 60 200); }
.cs .scoop { corner-shape: scoop; border: 2px solid rgb(30 60 200); box-shadow: inset 2px 3px 0 rgb(200 40 60); }
.cs .clip { corner-shape: superellipse(-0.5) squircle; overflow: hidden; }
.cs .clip i { display: block; width: 30px; height: 30px; margin: -3px; background: rgb(40 40 40); }
.cliprect s { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; white-space: nowrap; clip: rect(0 0 0 0); font: 16px sans-serif; color: rgb(200 30 30); }
</style>
<div class="g">
<div class="probe">${"<b></b>".repeat(6)}</div>
<div class="probe thin">${"<b></b>".repeat(6)}</div>
<div class="probe nudge">${"<b></b>".repeat(6)}</div>
<div class="probe odd">${"<b></b>".repeat(12)}</div>
<div class="probe cols"><div class="frag">${"<b></b>".repeat(11)}</div></div>
<div class="probe lines"><span>wide words wrap over several lines here</span></div>
<div class="probe cols"><div class="frag flex">${"<b></b>".repeat(7)}</div></div>
<div class="probe cols"><table>${"<tr><td></td><td></td></tr>".repeat(5)}</table></div>
<div class="probe cols short"><table class="collapsed">${"<tr><td></td><td></td></tr>".repeat(2)}<tr><td class="wide"></td><td></td></tr>${"<tr><td></td><td></td></tr>".repeat(2)}</table></div>
<ul class="probe list"><li></li><li><div></div></li><li class="dark"></li><li><span></span></li><li><div style="height: 6px"></div></li></ul>
<ul class="probe marks"><li><i></i></li><li class="circle"><i></i></li><li class="square"><i></i></li><li></li></ul>
<details class="probe marks"><summary><i></i></summary></details>
<details class="probe marks" open><summary><i></i></summary></details>
<div class="probe scrolled"><div class="carousel"><b></b><b></b><b></b></div></div>
<div class="probe spilled"><p><i></i><i></i></p><div class="scroller"><div><i></i></div></div></div>
<div class="probe paged"><div class="pages"><i></i><i></i><i></i><i></i></div></div>
<div class="probe small grad"></div>
<div class="probe small grad across"></div>
<div class="probe small grad boxed"></div>
<div class="probe small grad stops"></div>
<div class="probe small grad" id="sn-grow" style="height: 12px"></div>
<div class="probe small change" id="sn-color"><b></b></div>
<div class="probe small change" id="sn-border"><b></b></div>
<div class="probe small change" id="sn-shadow"><b></b></div>
<div class="probe small change" id="sn-revert"><b></b></div>
<div class="probe vmarks">${["", " lr", " lr outside"].map((kind) => `<ul class="marks vertical${kind}"><li><i></i></li><li class="circle"><i></i></li><li class="square"><i></i></li></ul>`).join("")}</div>
<div class="probe lines clone"><span>wrap words here</span></div>
<div class="probe anch"><i></i><b></b><s></s></div>
<div class="probe shade near"><i></i></div>
<div class="probe shade far"><i></i></div>
<div class="probe vt"><b id="sn-vt"></b></div>
<div class="probe svt"><b id="sn-svt"></b></div>
<div class="probe cliprect"><b><i></i></b><u></u><s>visually hidden label</s></div>
<div class="probe target"><b id="sn-target"></b></div>
<div class="probe smoothed" id="sn-smoothed"><b></b><b></b></div>
<div class="probe imported"></div>
<div class="probe shut" id="sn-hidden"><b></b><b></b></div>
<div class="probe scoped"><b></b><div class="stop"><b></b></div><div><style>@scope { b { background: rgb(30 60 200); } }</style><b></b></div></div>
<div class="probe imaged"><i></i><u></u><s></s></div>
<div class="probe live"><b id="sn-live"></b><i id="sn-shown"></i></div>
<div class="probe sub"><div><b></b><b></b><b></b></div></div>
<div class="probe smil"><svg width="24" height="24"><rect width="10" height="24" fill="rgb(200 40 40)"><set attributeName="fill" to="rgb(30 60 200)" /></rect><rect x="12" width="12" height="12" fill="rgb(40 40 40)"><animateTransform attributeName="transform" type="translate" to="0 12" dur="0.01s" fill="freeze" /><animate attributeName="fill-opacity" values="1;0.5" dur="0.01s" fill="freeze" /></rect></svg></div>
<div class="probe mp"><i></i><b></b></div>
<div class="probe pix"><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4zwAEIOI/kAAAG/ID/VxhF44AAAAASUVORK5CYII=" alt=""><i></i><b></b></div>
<div class="probe crisp"><svg width="24" height="24"><defs><marker id="sn-dot" markerWidth="4" markerHeight="4" refX="2" refY="2" markerUnits="userSpaceOnUse"><rect width="4" height="4" fill="rgb(200 30 30)" /></marker></defs><rect x="1.3" y="1.6" width="9.4" height="9.2" fill="rgb(40 40 40)" shape-rendering="crispEdges" /><polyline points="13 4 21 4 21 12" fill="none" stroke="rgb(30 60 200)" stroke-width="2" marker-mid="url(#sn-dot)" /><rect x="3" y="14" width="18" height="7" fill="rgb(30 200 60)" stroke="rgb(40 40 40)" stroke-width="3" style="paint-order: stroke" /></svg></div>
<div class="probe ocm"><i><b></b></i><u><b></b></u></div>
<div class="probe lsi"><ul><li></li></ul></div>
<div class="probe bga"><i></i><u id="sn-local"><b></b></u></div>
<div class="probe ior"><img src="${TURNED}" alt=""><img class="n" src="${TURNED}" alt=""><i></i><s></s></div>
<div class="probe gio"><b></b><b class="n"></b><u></u></div>
<div class="probe zm"><i></i><b></b></div>
<div class="probe fl"><p>ab cd ef gh</p></div>
<div class="probe bio"><i></i><u></u></div>
<div class="probe rb">X<ruby>X<rt>XXXXXX</rt></ruby>X<br><ruby class="under">XX<rt>XXXXXXXX</rt></ruby></div>
<div class="probe il">XX X X</div>
<div class="probe top">${"<div><i popover=manual></i></div>".repeat(4)}<dialog></dialog></div>
<div class="probe cs"><b class="squircle"></b><b class="bevel"></b><b class="scoop"></b><b class="clip"><i></i></b></div>
</div>
<div id="sn-pan" style="position: fixed; right: 0; top: 40%; width: 12px; height: 120px; overflow: auto; opacity: 0; touch-action: pan-down"><div style="height: 600px"></div></div>
<input id="sn-field" style="position: fixed; left: 0; top: 30%; z-index: 1; opacity: 0; field-sizing: content; font: 16px sans-serif">
<span id="sn-field-text" style="position: fixed; left: 0; top: 0; opacity: 0; font: 16px sans-serif">hello</span>`;
const SCENE = `(() => {
  document.body.replaceChildren();
  const style = document.createElement("style");
  style.textContent = \`
@keyframes sn-held { from, to { translate: -8px 0; opacity: 0.6; } }
@keyframes sn-faded { from, to { opacity: 0.7; } }
#sn-scene { position: fixed; left: 0; right: 0; top: 120px; height: 220px; background: repeating-linear-gradient(rgb(250 220 220) 0 10px, white 10px 20px); }
.sn-c { position: fixed; width: 60px; height: 30px; }
#sn-clipped { left: 20px; top: 140px; overflow: hidden; background: rgb(30 200 60); }
#sn-clipped b { display: block; width: 90px; height: 40px; background: rgb(40 40 40); animation: sn-held 1s linear infinite; }
#sn-under { left: 20px; top: 200px; z-index: 8; background: rgb(30 200 60); animation: sn-faded 1s linear infinite; }
#sn-over { left: 50px; top: 210px; z-index: 9; background: rgb(200 30 30); }
#sn-toast { left: 40px; top: 270px; width: 80px; z-index: 10; border-radius: 6px; background: rgb(30 60 200); box-shadow: 0 2px 6px rgb(0 0 0 / 0.4); animation: sn-held 1s linear infinite; }
#sn-toast b { display: block; width: 20px; height: 8px; margin: 8px 0 0 8px; background: rgb(250 220 220); }
#sn-cover { position: fixed; left: 0; top: 0; width: 1px; height: 1px; z-index: 100; }
\`;
  document.head.append(style);
  document.body.insertAdjacentHTML("beforeend", '<div id="sn-scene"></div><div class="sn-c" id="sn-clipped"><b></b></div><div class="sn-c" id="sn-under"></div><div class="sn-c" id="sn-over"></div><div class="sn-c" id="sn-toast"><b></b></div><div id="sn-cover" hidden></div>');
  document.getElementById("sn-toast").addEventListener("pointerdown", (event) => { globalThis.snToast = event.target.closest("#sn-toast") == null ? "something else" : "the toast"; });
  return "ok";
})()`;
const CUE = `(() => {
  document.body.replaceChildren();
  const style = document.createElement("style");
  style.textContent = "#sn-cue::cue { color: rgb(255 0 128); background: rgb(0 128 128); font-size: 24px; font-family: monospace; text-shadow: 0 6px rgb(20 90 40); outline: 3px solid rgb(90 40 10) }";
  document.head.append(style);
  const video = document.createElement("video");
  video.id = "sn-cue";
  video.muted = true;
  video.style.cssText = "display: block; margin-top: 100px; width: 320px; height: 180px";
  const track = video.addTextTrack("subtitles", "", "en");
  track.mode = "showing";
  track.addCue(new VTTCue(0, 600, "Nativium cue"));
  video.addEventListener("loadedmetadata", () => { video.currentTime = 0.5; }, { once: true });
  video.src = "/media/clip.mp4";
  document.body.append(video);
})()`;
const portraitClip = (hasMirrored: boolean): string => `(async () => {
  const clip = new Uint8Array(await (await fetch("/media/clip.mp4")).arrayBuffer());
  const view = new DataView(clip.buffer);
  const matrixOf = () => {
    for (let at = 0; at < clip.length - 84; at += 1)
      if (view.getUint32(at) === 0x746b6864 && view.getUint32(at + 80) !== 0) return at + 44;
    throw new Error("the clip has no video track");
  };
  const look = async (matrix) => {
    const at = matrixOf();
    matrix?.forEach((value, index) => view.setInt32(at + index * 4, value));
    const video = document.createElement("video");
    const until = (name) => new Promise((done, fail) => {
      video.addEventListener(name, done, { once: true });
      video.addEventListener("error", () => fail(new Error(video.error?.message)), { once: true });
    });
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.style.cssText = "position: fixed; left: 0; top: 0; width: 160px; height: 160px";
    document.body.append(video);
    const loaded = until("loadeddata");
    video.src = URL.createObjectURL(new Blob([clip], { type: "video/mp4" }));
    await loaded;
    const seeked = until("seeked");
    video.currentTime = 2;
    await seeked;
    await new Promise((done) => setTimeout(done, 1500));
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    context.drawImage(video, 0, 0);
    video.remove();
    return { width: canvas.width, height: canvas.height, pixel: (x, y) => context.getImageData(x, y, 1, 1).data };
  };
  const flat = await look(null);
  const wrong = async ([a, b, c, d, x], from) => {
    const turned = await look([a, b, 0, c, d, 0, x, 0, 16384].map((value) => value * 65536));
    let off = 0;
    for (let down = 0; down < 8; down += 1)
      for (let across = 0; across < 8; across += 1) {
        const x = Math.floor(((across + 0.5) * turned.width) / 8);
        const y = Math.floor(((down + 0.5) * turned.height) / 8);
        const wanted = flat.pixel(...from(x, y));
        if (turned.pixel(x, y).some((value, channel) => Math.abs(value - wanted[channel]) > 40)) off += 1;
      }
    return off;
  };
  const upright = await wrong([0, 1, -1, 0, 180], (x, y) => [y, 179 - x]);
  if (!${hasMirrored}) return String(upright);
  const mirrored = [
    await wrong([-1, 0, 0, 1, 320], (x, y) => [319 - x, y]),
    await wrong([0, 1, 1, 0, 0], (x, y) => [y, x]),
  ];
  return String(Math.max(upright, ...mirrored));
})()`;
const HIDDEN_CLIP = `(async () => {
  const once = (video, name) => new Promise((done) => video.addEventListener(name, done, { once: true }));
  const look = async (hide) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.style.cssText = "position: absolute; left: 0; top: 0; width: 160px; height: 90px";
    await hide(video);
    if (video.src === "") {
      video.src = "/media/clip.mp4";
      await once(video, "loadeddata");
    }
    const seeked = once(video, "seeked");
    video.currentTime = 2;
    await seeked;
    await new Promise((done) => setTimeout(done, 500));
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext("2d");
    context.drawImage(video, 0, 0);
    video.remove();
    scrollTo(0, 0);
    return (x, y) => context.getImageData(x, y, 1, 1).data;
  };
  const shown = await look((video) => document.body.append(video));
  const seen = async (video, source = "/media/clip.mp4") => {
    document.body.append(video);
    video.src = source;
    await once(video, "loadeddata");
    await new Promise((done) => setTimeout(done, 500));
  };
  const spacer = document.createElement("div");
  spacer.style.cssText = "position: absolute; top: 0; width: 1px; height: 6000px";
  document.body.append(spacer);
  const cases = {
    "never added": () => {},
    "display: none": (video) => { video.style.display = "none"; document.body.append(video); },
    "below the page": (video) => { video.style.top = "5000px"; document.body.append(video); },
    "scrolled away": async (video) => { await seen(video); scrollTo(0, 4000); },
    "removed": async (video) => { await seen(video); video.remove(); },
  };
  const wrong = { "to its edges": 0 };
  for (const file of ["edges", "edges-turned"]) {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.style.cssText = "position: absolute; left: 0; top: 0; width: 90px; height: 160px";
    await seen(video, "/media/" + file + ".mp4");
    const canvas = document.createElement("canvas");
    canvas.width = 358;
    canvas.height = 638;
    const context = canvas.getContext("2d");
    context.drawImage(video, 0, 0);
    video.remove();
    const green = [0, 255, 0];
    const blue = [0, 0, 255];
    const red = [255, 0, 0];
    const yellow = [255, 255, 0];
    const edges = [
      [1, 319, green], [37, 319, green], [42, 319, blue],
      [315, 319, blue], [320, 319, red], [356, 319, red],
      [179, 1, blue], [179, 595, blue], [179, 600, yellow], [179, 636, yellow],
    ];
    for (const [x, y, color] of edges) {
      const drawn = context.getImageData(x, y, 1, 1).data;
      if (color.some((value, channel) => Math.abs(value - drawn[channel]) > 90)) wrong["to its edges"] += 1;
    }
  }
  for (const [name, hide] of Object.entries(cases)) {
    const hidden = await look(hide);
    wrong[name] = 0;
    for (let y = 11; y < 180; y += 22)
      for (let x = 20; x < 320; x += 40) {
        const wanted = shown(x, y);
        if (hidden(x, y).some((value, channel) => Math.abs(value - wanted[channel]) > 40)) wrong[name] += 1;
      }
  }
  spacer.remove();
  return JSON.stringify(wrong);
})()`;
const SOUGHT: Array<
  [
    name: string,
    elements: number,
    isShown: boolean,
    isPlaying: boolean,
    times: Array<number>,
  ]
> = [
  ["paused, on the screen", 1, true, false, [2, 4, 1, 3, 5.5, 3.5, 0.2]],
  [
    "playing, on the screen",
    1,
    true,
    true,
    [2, 3.5, 1, 3, 0.2, 2, 3.5, 1, 3, 0.2],
  ],
  ["paused, off it", 1, false, false, [2, 4, 1, 3, 5.5, 3.5, 0.2]],
  ["playing, off it", 1, false, true, [2, 3.5, 1, 3, 0.2, 2, 3.5, 1, 3, 0.2]],
  [
    "paused, to the clip's end, where the last picture comes late, in three more elements, since the first one after a launch hides it",
    3,
    true,
    false,
    [4, 1, 5.5, 2, 4, 3, 5.5],
  ],
];
const seeks = (
  isShown: boolean,
  isPlaying: boolean,
  times: Array<number>,
): string => `(async () => {
  const once = (name) => new Promise((done) => video.addEventListener(name, done, { once: true }));
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 180;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.style.cssText = "position: absolute; left: 0; top: 0; width: 160px; height: 90px";
  if (${isShown}) document.body.append(video);
  video.src = "/media/clip.mp4";
  await once("loadeddata");
  if (${isPlaying}) await video.play();
  const read = () => {
    context.drawImage(video, 0, 0);
    return context.getImageData(0, 0, 320, 180).data;
  };
  const apart = (one, other) => {
    let sum = 0;
    for (let at = 0; at < one.length; at += 1) sum += Math.abs(one[at] - other[at]);
    return sum;
  };
  const settled = async () => {
    const end = performance.now() + 150;
    while (performance.now() < end) {
      await new Promise((done) => setTimeout(done, 5));
      read();
    }
    return read();
  };
  let old = 0;
  let before = await settled();
  for (const time of ${JSON.stringify(times)}) {
    const seeked = once("seeked");
    video.currentTime = time;
    await seeked;
    const drawn = read();
    const after = await settled();
    if (apart(drawn, before) * 2 < apart(before, after)) old += 1;
    before = after;
  }
  video.pause();
  video.remove();
  return String(old);
})()`;
const SETUP = `(() => {
  document.body.style.margin = "0";
  const host = document.createElement("div");
  host.id = "sn-paint";
  host.setAttribute("style", "position: absolute; left: 0; top: max(24px, env(safe-area-inset-top)); right: 0; min-height: 800px; background: white; z-index: 2147483647");
  host.innerHTML = '<div id="sn-marker" style="width: 12px; height: 12px; background: rgb(255 0 255)"></div>' + ${JSON.stringify(PROBES)};
  document.body.append(host);
  const find = (id) => document.getElementById(id).style;
  const layer = document.querySelector("#sn-paint .top");
  const { left, top } = layer.getBoundingClientRect();
  const opened = [...layer.querySelectorAll("[popover], dialog")];
  for (const [index, element] of opened.entries()) {
    element.style.left = left + scrollX + "px";
    element.style.top = top + scrollY + index * 8 + "px";
    if (element.matches("dialog")) element.showModal();
    else element.showPopover();
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    find("sn-color").backgroundColor = "rgb(30 200 60)";
    find("sn-revert").backgroundColor = "rgb(30 200 60)";
    setTimeout(() => {
      const [, styled, inside, moved, modal] = opened;
      styled.style.display = "none";
      inside.parentElement.hidden = true;
      modal.removeAttribute("open");
      layer.append(moved, modal);
      find("sn-border").borderWidth = "5px";
      find("sn-border").borderBottomColor = "rgb(30 200 60)";
      find("sn-shadow").boxShadow = "inset 0 0 0 3px rgb(40 40 40)";
      find("sn-revert").backgroundColor = "";
      find("sn-grow").height = "20px";
      find("sn-grow").backgroundImage = "linear-gradient(rgb(30 200 60), rgb(40 40 40))";
      location.hash = "#sn-target";
      document.getElementById("sn-smoothed").scrollTop = 12;
      document.getElementById("sn-local").scrollTop = 12;
      const shut = document.getElementById("sn-hidden");
      shut.scrollTop = 12;
      shut.addEventListener("pointerdown", (event) => { globalThis.snHit = event.target === shut.lastElementChild ? "the second child" : event.target === shut.firstElementChild ? "the first child" : "the box"; });
      const imported = document.createElement("style");
      imported.textContent = '@import url("data:text/css,' + encodeURIComponent("#sn-paint .g > .imported { background: rgb(30 200 60) }") + '");';
      document.head.append(imported);
      const transition = document.startViewTransition(() => document.getElementById("sn-vt").classList.add("moved"));
      const scope = document.querySelector(".svt");
      if ("startViewTransition" in scope) document.getElementById("sn-svt").style.viewTransitionName = "sn-scoped";
      const scoped = scope.startViewTransition?.(() => document.getElementById("sn-svt").classList.add("moved"));
      Promise.all([transition.ready, scoped?.ready]).then(() => {
        for (const animation of document.getAnimations()) {
          if (!animation.effect?.pseudoElement?.startsWith("::view-transition")) continue;
          animation.pause();
          animation.currentTime = 125;
        }
        requestAnimationFrame(() => {
          document.getElementById("sn-live").classList.add("moved");
          requestAnimationFrame(() => document.getElementById("sn-shown").classList.add("shown"));
        });
      });
    }, 150);
  }));
})()`;
const CHROME_TOLERATED = {
  ".cs":
    "before 159 applies the contoured border outsets before pixel snapping, so dots around shaped corners land elsewhere",
  ".paged":
    "before 159 marks the last column scroll marker current after the :target probe's fragment navigation, though scrollLeft stays 0",
};

const EMULATOR_TOLERATED = { ".imaged": 20, ".mp": 30, ".bio": 16 };

const ANDROID_TOLERATED = {
  ".rb": [1000, "Chrome on Android rounding"],
  ".il": [160, "Chrome on Android rounding"],
  ".cs": [8, "fractional inset shadow"],
  ".svt": [40, "snapped moving snapshot"],
};

const SAFARI_METRICS = [
  ".lines",
  ".marks",
  ".scrolled",
  ".vmarks",
  ".lsi",
  ".fl",
];

const MEASURE = `JSON.stringify({
  dpr: devicePixelRatio,
  width: innerWidth,
  probes: [document.getElementById("sn-marker"), ...document.querySelectorAll("#sn-paint .probe")].map((element) => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }),
  lacking: [...document.querySelectorAll("#sn-paint .probe")].flatMap((element, index) => element.matches(".svt") && !("startViewTransition" in Element.prototype) ? [[index, "lacks this feature"]] : Number(navigator.userAgent.split("Chrome/")[1]?.split(".")[0] ?? 999) < 159 ? Object.entries(${JSON.stringify(CHROME_TOLERATED)}).filter(([selector]) => element.matches(selector)).map(([, reason]) => [index, reason]) : []),
  emulated: (() => { try { const gl = document.createElement("canvas").getContext("webgl"); const info = gl?.getExtension("WEBGL_debug_renderer_info"); return info != null && String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)).includes("SwiftShader"); } catch { return false; } })() ? [...document.querySelectorAll("#sn-paint .probe")].flatMap((element, index) => Object.entries(${JSON.stringify(EMULATOR_TOLERATED)}).filter(([selector]) => element.matches(selector)).map(([, limit]) => [index, limit, "emulator GPU"])) : [],
  android: navigator.userAgent.includes("Android") ? [...document.querySelectorAll("#sn-paint .probe")].flatMap((element, index) => Object.entries(${JSON.stringify(ANDROID_TOLERATED)}).filter(([selector]) => element.matches(selector)).map(([, [limit, kind]]) => [index, limit, kind])) : [],
  safari: [...document.querySelectorAll("#sn-paint .probe")].flatMap((element, index) => element.matches(${JSON.stringify(SAFARI_METRICS.join(", "))}) ? [index] : []),
})`;

const WITH_SAFARI_METRICS = String.raw`(() => {
  const probes = [...document.querySelectorAll("#sn-paint .probe")];
  const sizes = new Set();
  const lines = [];
  for (const probe of probes.filter((element) => element.matches(${JSON.stringify(SAFARI_METRICS.join(", "))}))) {
    for (const element of [probe, ...probe.querySelectorAll("*")]) {
      const style = getComputedStyle(element);
      if (!style.fontFamily.includes("sans-serif")) continue;
      const size = parseFloat(style.fontSize);
      sizes.add(size);
      element.style.fontFamily = "sn-safari-" + size;
    }
  }
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (!rule.selectorText?.includes("::first-line") || !rule.style.fontSize.endsWith("px") || !${JSON.stringify(SAFARI_METRICS)}.some((selector) => rule.selectorText.includes(selector))) continue;
      const size = parseFloat(rule.style.fontSize);
      sizes.add(size);
      lines.push(rule.selectorText + " { font-family: sn-safari-" + size + "; }");
    }
  }
  const faces = [...sizes].map((size) => {
    const [rawAscent, rawDescent] = [size * 1577 / 2048, size * 471 / 2048];
    const descent = Math.round(rawDescent);
    const ascent = Math.round(rawAscent + Math.round((rawAscent + rawDescent) * 0.15));
    return "@font-face { font-family: sn-safari-" + size + "; src: local('Arial'); ascent-override: " + ascent / size * 100 + "%; descent-override: " + descent / size * 100 + "%; line-gap-override: 0%; }";
  });
  const sheet = document.createElement("style");
  sheet.textContent = [...faces, ...lines].join("\n");
  document.head.append(sheet);
  return document.fonts.ready.then(() => 0);
})()`;

function output(args: Array<string>): string {
  return execFileSync(adb, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  }).trim();
}

function quietly(args: Array<string>): void {
  try {
    simctl(args);
  } catch {}
}

async function decode(page: Page, png: Buffer): Promise<Bitmap> {
  const [width, height, base64] = await page.evaluate(async (encoded) => {
    const bytes = Uint8Array.from(
      atob(encoded),
      (char) => char.codePointAt(0) ?? 0,
    );
    const bitmap = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (context == null) throw new Error("no 2d context");
    context.drawImage(bitmap, 0, 0);
    let binary = "";
    for (const byte of context.getImageData(0, 0, bitmap.width, bitmap.height)
      .data)
      binary += String.fromCodePoint(byte);
    return [bitmap.width, bitmap.height, btoa(binary)] as const;
  }, png.toString("base64"));
  return { width, height, data: Buffer.from(base64, "base64") };
}

function origin(image: Bitmap): [number, number] {
  for (let at = 0; at < image.data.length; at += 4)
    if (
      (image.data[at] ?? 0) > 240 &&
      (image.data[at + 1] ?? 255) < 15 &&
      (image.data[at + 2] ?? 0) > 240
    )
      return [(at / 4) % image.width, Math.floor(at / 4 / image.width)];
  return [0, 0];
}

function wrongPixels(
  a: Bitmap,
  b: Bitmap,
  from: [number, number],
  to: [number, number],
  size: [number, number],
): number {
  const isDifferent = (x: number, y: number): boolean => {
    const i = ((from[1] + y) * a.width + from[0] + x) * 4;
    const j = ((to[1] + y) * b.width + to[0] + x) * 4;
    let difference = 0;
    for (const c of [0, 1, 2])
      difference = Math.max(
        difference,
        Math.abs((a.data[i + c] ?? 0) - (b.data[j + c] ?? 0)),
      );
    return difference > 96;
  };
  let wrong = 0;
  for (let y = 0; y < size[1]; y++)
    for (let x = 0; x < size[0]; x++) if (isDifferent(x, y)) wrong++;
  return wrong;
}

const TAGS = [...PROBES.matchAll(/<\w+ class="probe[^>]*>/g)].map(
  ([tag]) => tag,
);

function compare(
  a: Bitmap,
  b: Bitmap,
  wanted: Array<Rect>,
  got: Array<Rect>,
  dpr: number,
  emulated: Array<[number, number, string]> = [],
): Array<string> {
  const [ax, ay] = origin(a);
  const [bx, by] = origin(b);
  const device = (value: number): number =>
    Math.round(Math.round(value * dpr * 64) / 64) - 2;
  return measuredProbes(
    TAGS,
    wanted,
    got,
    (index, [marker, rect], [gotMarker, other]) => {
      const size: [number, number] = [
        Math.round(rect.width * dpr) + 4,
        Math.round(rect.height * dpr) + 4,
      ];
      const left = device(rect.x - marker.x);
      const top = device(rect.y - marker.y);
      const wrong = wrongPixels(
        a,
        b,
        [ax + left, ay + top],
        [
          bx + device(other.x - gotMarker.x),
          by + device(other.y - gotMarker.y),
        ],
        size,
      );
      const [, allowed, kind] = emulated.find(([at]) => at === index) ?? [
        index,
        0,
        "",
      ];
      const excused = wrong <= allowed ? wrong : 0;
      return `probe ${index}: ${wrong - excused} wrong of ${size[0] * size[1]} device pixels${excused > 0 ? ` (${excused} within the ${kind} tolerance)` : ""}`;
    },
  );
}

const server = createServer((_request, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin: 0"><script>${SETUP}</script>`,
  );
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const port = typeof address === "object" && address != null ? address.port : 0;
const base = `http://127.0.0.1:${port}`;

function shell(...args: Array<string>): string {
  return output(["-s", serial ?? "", "shell", ...args]);
}

async function capture(page: Page, width: number): Promise<Buffer> {
  const session = await page.context().newCDPSession(page);
  const height = await page.evaluate<number>(
    "document.documentElement.scrollHeight",
  );
  const { data } = await session.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  });
  return Buffer.from(data, "base64");
}

function overlay(
  full: Bitmap,
  visible: Bitmap,
  rows: number,
  [fx, fy]: [number, number],
): void {
  const [vx, vy] = origin(visible);
  const span = Math.min(full.width - fx, visible.width - vx);
  for (let row = -2; row < rows; row++) {
    if (fy + row < 0 || vy + row < 0) continue;
    if (fy + row >= full.height || vy + row >= visible.height) return;
    const from = ((vy + row) * visible.width + vx) * 4;
    const to = ((fy + row) * full.width + fx) * 4;
    full.data.set(visible.data.subarray(from, from + span * 4), to);
  }
}

async function chrome(): Promise<Shot> {
  prepareChrome(serial, CHROME);
  const forward = output([
    "-s",
    serial ?? "",
    "forward",
    "tcp:0",
    "localabstract:chrome_devtools_remote",
  ]);
  try {
    shell("am", "force-stop", CHROME);
    const url = `${base}/paint-${Date.now()}`;
    shell("am", "start", "-a", "android.intent.action.VIEW", "-d", url, CHROME);
    const deadline = Date.now() + 90_000;
    for (;;) {
      try {
        const browser = await chromium.connectOverCDP(
          `http://127.0.0.1:${forward}`,
        );
        try {
          const tab = browser
            .contexts()
            .flatMap((context) => context.pages())
            .find((each) => each.url().split("#", 1)[0] === url);
          if (tab != null) {
            await tab.waitForLoadState("load");
            await delay(2000);
            const measured = JSON.parse(
              await tab.evaluate<string>(MEASURE),
            ) as Omit<Shot, "png">;
            const visible = screen();
            return {
              ...measured,
              visible,
              png: await capture(tab, measured.width),
            };
          }
        } finally {
          await browser.close();
        }
      } catch (error) {
        if (Date.now() > deadline) throw error;
      }
      await delay(1000);
    }
  } finally {
    shell("am", "force-stop", CHROME);
    releaseChrome(serial);
    output(["-s", serial ?? "", "forward", "--remove", `tcp:${forward}`]);
  }
}

async function oracle(
  dpr: number,
  width: number,
  hasSafariMetrics = false,
): Promise<Shot> {
  const browser = await chromium.launch({
    args: [`--force-device-scale-factor=${dpr}`],
  });
  try {
    const page = await browser.newPage({
      viewport: { width, height: 800 },
      screen: { width, height: 800 },
      deviceScaleFactor: 0,
      isMobile: true,
      hasTouch: true,
    });
    await page.goto(`${base}/oracle`);
    if (hasSafariMetrics) await page.evaluate(WITH_SAFARI_METRICS);
    await delay(1000);
    const measured = JSON.parse(await page.evaluate<string>(MEASURE)) as Omit<
      Shot,
      "png"
    >;
    const session = await page.context().newCDPSession(page);
    const { data } = await session.send("Page.captureScreenshot", {
      format: "png",
    });
    const visible = Buffer.from(data, "base64");
    return { ...measured, visible, png: await capture(page, width) };
  } finally {
    await browser.close();
  }
}

async function drive(
  dev: Dev,
  script: string | Array<string>,
  op: Op = "eval",
): Promise<string> {
  return dev.driveText(op, typeof script === "string" ? [script] : script);
}

function screen(): Buffer {
  return screenshot(target());
}

const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "paint";

async function native(): Promise<Shot> {
  const dev = await startDev(lab, {
    launch: [platform],
    on: serial ?? udid ?? "",
    ready: LAB_READY,
  });
  try {
    const sought: Record<string, [number, number]> = {};
    for (const [name, elements, isShown, isPlaying, times] of SOUGHT) {
      let old = 0;
      for (let element = 0; element < elements; element += 1)
        old += Number(
          JSON.parse(await drive(dev, seeks(isShown, isPlaying, times))),
        );
      sought[name] = [old, elements * times.length];
    }
    if (
      !(await isEventually(async () => {
        await drive(dev, SETUP);
        return true;
      }, 300_000))
    )
      throw new Error("the lab never ran the paint setup");
    await delay(3000);
    if (isControl)
      await drive(
        dev,
        'document.getElementById("sn-color").style.backgroundColor = "rgb(200 30 60)"',
      );
    const measured = JSON.parse(
      JSON.parse(await drive(dev, MEASURE)) as string,
    ) as Omit<Shot, "png">;
    const png = screen();
    await drive(
      dev,
      "(() => { for (const animation of document.getAnimations()) if (animation.effect?.pseudoElement?.startsWith('::view-transition')) animation.finish(); })()",
    );
    await delay(1000);
    await drive(dev, "#sn-hidden", "tap");
    const hit = JSON.parse(
      await drive(dev, 'String(globalThis.snHit ?? "nothing")'),
    ) as string;

    const [x, y] = JSON.parse(
      JSON.parse(
        await drive(
          dev,
          'JSON.stringify((({ left, top, width }) => [Math.round(left + width / 2), Math.round(top)])(document.getElementById("sn-pan").getBoundingClientRect()))',
        ),
      ) as string,
    ) as [number, number];
    const scrolled = async (): Promise<number> =>
      Number(
        JSON.parse(
          await drive(
            dev,
            'String(document.getElementById("sn-pan").scrollTop)',
          ),
        ),
      );
    const panned: [number, number] = [0, 0];
    const drags: Array<[number, number]> = [
      [100, 20],
      [20, 100],
    ];
    for (const [index, [from, to]] of drags.entries()) {
      await drive(dev, [x, y + from, x, y + to, 300].map(String), "drag");
      await delay(1500);
      panned[index] = await scrolled();
    }
    const width = async (id: string): Promise<number> =>
      Number(
        JSON.parse(
          await drive(
            dev,
            `String(document.getElementById("${id}").getBoundingClientRect().width)`,
          ),
        ),
      );
    const empty = await width("sn-field");
    await drive(dev, ["#sn-field", "hello"], "type");
    await delay(500);
    const typed: [number, number, number] = [
      empty,
      await width("sn-field"),
      await width("sn-field-text"),
    ];
    const turned = Number(
      JSON.parse(await drive(dev, portraitClip(platform === "ios"))),
    );
    const hidden = JSON.parse(
      JSON.parse(await drive(dev, HIDDEN_CLIP)) as string,
    ) as Record<string, number>;
    await drive(dev, CUE);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await delay(500);
      const shown = JSON.parse(
        await drive(
          dev,
          'String(document.getElementById("sn-cue").textTracks[0].activeCues.length)',
        ),
      ) as string;
      if (shown === "1") break;
    }
    await delay(1500);
    const cue = screen();
    return {
      ...measured,
      png,
      hit,
      panned,
      typed,
      cue,
      turned,
      hidden,
      sought,
      ...(await composite(dev)),
    };
  } finally {
    await dev.close();
  }
}

async function composite(
  dev: Dev,
): Promise<
  Pick<
    Shot,
    "toasted" | "composited" | "covered" | "promoted" | "returned" | "scene"
  >
> {
  if (serial != null) output(["-s", serial, "logcat", "-c"]);
  await drive(dev, SCENE);
  await delay(3000);
  await drive(
    dev,
    'String(document.querySelector("#sn-toast b").style.background = "rgb(20 160 60)")',
  );
  await delay(3000);
  const composited = screen();
  const logged =
    serial == null
      ? []
      : output(["-s", serial, "logcat", "-d", "-s", "Nativium:I"]).split("\n");
  const promoted = logged.filter((line) =>
    line.includes("on its own surface"),
  ).length;
  const returned = logged.filter((line) =>
    line.includes("back on the window"),
  ).length;
  await drive(dev, "#sn-toast", "tap");
  const toasted = JSON.parse(
    await drive(dev, 'String(globalThis.snToast ?? "nothing")'),
  ) as string;
  const scene = JSON.parse(
    JSON.parse(
      await drive(
        dev,
        'JSON.stringify(document.getElementById("sn-scene").getBoundingClientRect())',
      ),
    ) as string,
  ) as Rect;
  await drive(
    dev,
    'String(document.getElementById("sn-cover").hidden = false)',
  );
  await delay(2000);
  const covered = screen();
  return { toasted, composited, covered, promoted, returned, scene };
}

let expected: Shot;
let actual: Shot;
let fallback: Shot | null = null;
let metrics: Shot | null = null;
const reference = platform === "android" ? "Chrome" : "Chromium";
const night =
  platform === "android"
    ? shell("cmd", "uimode", "night").split(": ", 2)[1]
    : null;
if (night != null && night !== "no") shell("cmd", "uimode", "night", "no");
try {
  execFileSync(
    "pnpm",
    [
      `dev-app:${platform}`,
      "--device",
      platform === "ios" ? (udid ?? "") : (process.env.SN_DEVICE ?? ""),
      lab,
    ],
    { cwd: root, stdio: ["ignore", "ignore", "inherit"] },
  );
  if (platform === "android")
    output(["-s", serial ?? "", "reverse", `tcp:${port}`, `tcp:${port}`]);
  actual = await native();
  expected =
    platform === "android"
      ? await chrome()
      : await oracle(actual.dpr, actual.width);
  if (expected.lacking.length > 0)
    fallback = await oracle(actual.dpr, Math.round(actual.width));
  if (platform === "ios")
    metrics = await oracle(actual.dpr, actual.width, true);
} finally {
  server.close();
  if (night != null && night !== "no")
    try {
      shell("cmd", "uimode", "night", night);
    } catch {}
  if (platform === "ios") quietly(["shutdown", udid ?? ""]);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const settled = async (shot: Shot): Promise<Bitmap> => {
    const full = await decode(page, shot.png);
    if (shot.visible != null)
      overlay(
        full,
        await decode(page, shot.visible),
        Math.round(20 * actual.dpr),
        [
          Math.round((shot.probes[0]?.x ?? 0) * actual.dpr),
          Math.round((shot.probes[0]?.y ?? 0) * actual.dpr),
        ],
      );
    return full;
  };
  const a = await settled(expected);
  const b = await decode(page, actual.png);
  const lines = compare(a, b, expected.probes, actual.probes, actual.dpr, [
    ...expected.emulated,
    ...expected.android,
  ]);
  if (fallback != null) {
    const chromium = compare(
      await settled(fallback),
      b,
      fallback.probes,
      actual.probes,
      actual.dpr,
      expected.android,
    );
    for (const [index, reason] of expected.lacking)
      lines[index] =
        `${chromium[index]} against Chromium, since ${reference} ${reason}`;
  }
  if (metrics != null) {
    const adjusted = compare(
      await settled(metrics),
      b,
      metrics.probes,
      actual.probes,
      actual.dpr,
    );
    for (const index of metrics.safari)
      lines[index] =
        `${adjusted[index]} against Chromium with text metrics: Safari on iOS (${lines[index]} without)`;
  }
  const saved = path.join(tmpdir(), `device-paint-${platform}`);
  writeFileSync(`${saved}-expected.png`, expected.png);
  if (actual.composited != null)
    writeFileSync(`${saved}-composited.png`, actual.composited);
  if (actual.covered != null)
    writeFileSync(`${saved}-covered.png`, actual.covered);
  writeFileSync(`${saved}-actual.png`, actual.png);
  if (actual.cue != null) writeFileSync(`${saved}-cue.png`, actual.cue);
  if (expected.visible != null)
    writeFileSync(`${saved}-visible.png`, expected.visible);
  if (metrics != null) writeFileSync(`${saved}-metrics.png`, metrics.png);
  if (fallback != null) writeFileSync(`${saved}-fallback.png`, fallback.png);
  if (fallback?.visible != null)
    writeFileSync(`${saved}-fallback-visible.png`, fallback.visible);
  writeFileSync(
    `${saved}-rects.json`,
    JSON.stringify({
      expected: expected.probes,
      actual: actual.probes,
      fallback: fallback?.probes,
    }),
  );
  process.stdout.write(
    `captures in ${saved}-expected.png and ${saved}-actual.png\n`,
  );
  process.stdout.write(
    `${lines.join("\n")}\nnative against ${reference} at ${actual.dpr}x\n`,
  );
  process.stdout.write(
    `a tap on the scrolled overflow: hidden box hit ${actual.hit}\n`,
  );
  process.stdout.write(
    `a tap on the animated fixed toast hit ${actual.toasted}\n`,
  );
  let sceneWrong = -1;
  let isHeld = false;
  if (
    actual.composited != null &&
    actual.covered != null &&
    actual.scene != null
  ) {
    const one = await decode(page, actual.composited);
    const two = await decode(page, actual.covered);
    const top = Math.ceil(actual.scene.y * actual.dpr);
    const bottom = Math.floor(
      (actual.scene.y + actual.scene.height) * actual.dpr,
    );
    sceneWrong = 0;
    for (let row = top; row < bottom; row += 1) {
      for (let column = 0; column < one.width; column += 1) {
        const at = (row * one.width + column) * 4;
        if (
          one.data[at] !== two.data[at] ||
          one.data[at + 1] !== two.data[at + 1] ||
          one.data[at + 2] !== two.data[at + 2]
        )
          sceneWrong += 1;
      }
    }
    const tint = (x: number): [number, number] => {
      const at =
        (Math.round(285 * actual.dpr) * one.width +
          Math.round(x * actual.dpr)) *
        4;
      return [one.data[at] ?? 0, (one.data[at + 2] ?? 0) - (one.data[at] ?? 0)];
    };
    const [, inside] = tint(34);
    const [faded] = tint(80);
    const [, outside] = tint(116);
    isHeld = inside > 60 && faded > 60 && outside < 30;
    process.stdout.write(
      `the composited toast ${isHeld ? "holds" : "lacks"} its constant animation (translate -8px, opacity 0.6)\n`,
    );
    process.stdout.write(
      `composited scene: ${sceneWrong} wrong of ${(bottom - top) * one.width} device pixels against the main-thread path, with ${actual.promoted} promotions to a surface and ${actual.returned} returns to the window after a content change\n`,
    );
  }
  const [up, down] = actual.panned ?? [0, 0];
  process.stdout.write(
    `touch-action: pan-down scrolled to ${up} on an upward drag and to ${down} on the downward drag after it\n`,
  );
  const isGated = up > 0 && down === up;
  const [empty, grown, text] = actual.typed ?? [0, 0, 0];
  process.stdout.write(
    `field-sizing: content grew from ${empty} to ${grown} for typed text ${text} wide\n`,
  );
  const isSized = Math.abs(grown - (empty - 1 + text)) <= 1;
  const cued: [number, number, number, number] = [0, 0, 0, 0];
  if (actual.cue != null) {
    const shot = await decode(page, actual.cue);
    const isNear = (at: number, [r, g, b]: [number, number, number]): boolean =>
      Math.abs((shot.data[at] ?? 0) - r) <= 24 &&
      Math.abs((shot.data[at + 1] ?? 0) - g) <= 24 &&
      Math.abs((shot.data[at + 2] ?? 0) - b) <= 24;
    for (let at = 0; at < shot.data.length; at += 4) {
      if (isNear(at, [255, 0, 128])) cued[0] += 1;
      if (isNear(at, [0, 128, 128])) cued[1] += 1;
      if (isNear(at, [20, 90, 40])) cued[2] += 1;
      if (isNear(at, [90, 40, 10])) cued[3] += 1;
    }
  }
  process.stdout.write(
    `::cue: ${cued[0]} text pixels in rgb(255 0 128) on ${cued[1]} background pixels in rgb(0 128 128), ${cued[2]} shadow pixels in rgb(20 90 40), and ${cued[3]} outline pixels in rgb(90 40 10)\n`,
  );
  const at = TAGS.findIndex((tag) => tag.includes('id="sn-color"'));
  const planted = lines.find((line) => line.startsWith(`probe ${at}: `));
  const [was = 0, now = 0] = [a, b].map(({ data }) => {
    let count = 0;
    for (let pixel = 0; pixel < data.length; pixel += 4)
      if (
        [200, 30, 60].every(
          (value, part) => Math.abs((data[pixel + part] ?? 0) - value) <= 24,
        )
      )
        count += 1;
    return count;
  });
  const painted = now - was;
  if (isControl && planted?.includes(": 0 wrong") === false && painted > 500)
    process.stdout.write(
      `control detected: ${planted}, with ${painted} more pixels in the planted color\n`,
    );
  const turnedWrong = actual.turned ?? 64;
  process.stdout.write(
    `portrait video in a canvas: ${turnedWrong} of 64 places wrong\n`,
  );
  const hidden = Object.entries(actual.hidden ?? { "to its edges": 20 });
  for (const [name, count] of hidden)
    process.stdout.write(
      `a video in a canvas, ${name}: ${count} of ${name === "to its edges" ? 20 : 64} places wrong\n`,
    );
  const sought = Object.entries<[number, number]>(
    actual.sought ?? { "not measured": [1, 1] },
  );
  for (const [name, [count, seeks]] of sought)
    process.stdout.write(
      `a video drawn as soon as it has sought, ${name}: ${count} of ${seeks} old pictures\n`,
    );
  const isCued =
    cued[0] > 100 && cued[1] > 1000 && cued[2] > 100 && cued[3] > 300;
  if (
    sceneWrong !== 0 ||
    !isHeld ||
    !isGated ||
    !isSized ||
    !isCued ||
    turnedWrong > 3 ||
    hidden.some(([name, count]) => count > (name === "to its edges" ? 0 : 3)) ||
    sought.some(([, [count]]) => count > 0) ||
    actual.hit !== "the second child" ||
    actual.toasted !== "the toast" ||
    (actual.promoted ?? 0) < (platform === "android" ? 2 : 0) ||
    (actual.returned ?? 0) < (platform === "android" ? 1 : 0) ||
    !isEveryProbeRight(lines)
  )
    process.exitCode = 1;
} finally {
  await browser.close();
}
