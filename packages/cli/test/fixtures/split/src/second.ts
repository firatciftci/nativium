import "./shared.module.css";
import { label } from "./both.ts";
import { state } from "./state.ts";

state.count += 10;
export const text = `${label("lazybeta")} ${state.count}`;
