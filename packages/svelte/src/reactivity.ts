import { onObserve } from "@nativium/core/integration";
import { createSubscriber } from "svelte/reactivity";

onObserve(createSubscriber);
