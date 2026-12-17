import "./shared.module.css";
import { label } from "./both.ts";
import { state } from "./state.ts";

state.count += 1;
export const text = `${label("lazyalpha")} ${state.count}`;
