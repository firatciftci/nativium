import "svelte/internal/init-operations";
import { onSettle } from "@nativium/core/integration";
import { flushSync } from "svelte";

onSettle(flushSync);
