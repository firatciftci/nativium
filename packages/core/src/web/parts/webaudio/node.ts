import { EventTarget, missingArguments } from "#web/events";
import { idl, illegal } from "#web/idl";
import type { AudioParam, ParamSpec } from "./param.ts";
import {
  atLeast,
  constructing,
  dictionary,
  enumValue,
  executing,
  indexSize,
  invalidAccess,
  notSupported,
  setting,
  unsignedLong,
} from "./convert.ts";
import { audioHost, released } from "./host.ts";
import { createParam, paramId, paramSlot } from "./param.ts";
import { contextSlot, TOKEN } from "./slots.ts";

export type CountMode = "max" | "clamped-max" | "explicit";
export type Interpretation = "speakers" | "discrete";
export type ChannelAttribute = "count" | "mode" | "interpretation";

export const COUNT_MODES = ["max", "clamped-max", "explicit"] as const;
export const INTERPRETATIONS = ["speakers", "discrete"] as const;

export type NodeInit = {
  context: object;
  name: string;
  kind: string;
  native: Record<string, unknown>;
  inputs: number;
  outputs: number;
  channelCount: number;
  channelCountMode: CountMode;
  channelInterpretation: Interpretation;
  params?: Array<ParamSpec>;
  options?: Record<string, unknown>;
  check?: (
    attribute: ChannelAttribute,
    value: number | string,
    where: string,
  ) => void;
};

type Edge = { target: object; input: number };

type NodeSlot = {
  id: number;
  context: object;
  name: string;
  inputs: number;
  outputs: number;
  channelCount: number;
  channelCountMode: CountMode;
  channelInterpretation: Interpretation;
  edges: Array<Array<Edge>>;
  params: Map<string, AudioParam>;
  check: NonNullable<NodeInit["check"]>;
  ids: Array<number>;
};

const slots = new WeakMap<object, NodeSlot>();

function slot(node: unknown): NodeSlot {
  const found = slots.get(node as object);
  if (found == null) throw illegal();
  return found;
}

export function nodeSlot(node: unknown): NodeSlot | undefined {
  return slots.get(node as object);
}

export function nodeId(node: AudioNode): number {
  return slot(node).id;
}

export function paramOf(node: unknown, name: string): AudioParam {
  const found = slot(node).params.get(name);
  if (found == null) throw illegal();
  return found;
}

export function contextOf(node: unknown): object {
  return slot(node).context;
}

export function channelCode(
  attribute: ChannelAttribute,
  value: string,
): number {
  return attribute === "mode"
    ? COUNT_MODES.indexOf(value as CountMode)
    : INTERPRETATIONS.indexOf(value as Interpretation);
}

function contextOfTarget(target: object): object | undefined {
  return slots.get(target)?.context ?? paramSlot(target)?.context;
}

function targetId(target: object): number {
  const node = slots.get(target);
  return node == null ? paramId(target as AudioParam) : node.id;
}

export function setChannelCount(
  node: AudioNode,
  value: number,
  where: string,
): void {
  if (value < 1 || value > 32)
    throw notSupported(
      `${where}The channel count provided (${value}) is outside the range [1, 32].`,
    );
  const self = slot(node);
  self.check("count", value, where);
  self.channelCount = value;
  audioHost().call(self.id, "setChannelCount", [value]);
}

export function applyChannelOptions(
  node: AudioNode,
  options: Record<string, unknown>,
  where: string,
): void {
  const self = slot(node);
  if (options.channelCount !== undefined)
    setChannelCount(node, unsignedLong(options.channelCount), where);
  if (options.channelCountMode !== undefined) {
    const mode = enumValue(
      options.channelCountMode,
      COUNT_MODES,
      "ChannelCountMode",
      `${where}Failed to read the 'channelCountMode' property from 'AudioNodeOptions': `,
    );
    self.check("mode", mode, where);
    self.channelCountMode = mode;
    audioHost().call(self.id, "setChannelCountMode", [
      channelCode("mode", mode),
    ]);
  }
  if (options.channelInterpretation === undefined) return;
  const interpretation = enumValue(
    options.channelInterpretation,
    INTERPRETATIONS,
    "ChannelInterpretation",
    `${where}Failed to read the 'channelInterpretation' property from 'AudioNodeOptions': `,
  );
  self.check("interpretation", interpretation, where);
  self.channelInterpretation = interpretation;
  audioHost().call(self.id, "setChannelInterpretation", [
    channelCode("interpretation", interpretation),
  ]);
}

export function contextFor(
  context: unknown,
  owner: string,
  arguments_: number,
  required = 1,
): object {
  if (arguments_ < required)
    throw missingArguments(owner, required, arguments_);
  if (contextSlot(context) == null)
    throw new TypeError(
      `${constructing(owner)}parameter 1 is not of type 'BaseAudioContext'.`,
    );
  return context as object;
}

export function optionsFor(
  value: unknown,
  owner: string,
  name: string,
): Record<string, unknown> {
  return dictionary(value, constructing(owner), name);
}

function isEdgeRemoved(
  edges: Array<Edge>,
  isMatch: (edge: Edge) => boolean,
): boolean {
  const kept = edges.filter((edge) => !isMatch(edge));
  const isRemoved = kept.length !== edges.length;
  edges.splice(0, edges.length, ...kept);
  return isRemoved;
}

function outputEdges(
  self: NodeSlot,
  index: number,
  where: string,
): Array<Edge> {
  if (index >= self.outputs)
    throw indexSize(
      `${where}The output index provided (${index}) is outside the range [0, ${self.outputs - 1}].`,
    );
  return self.edges[index] ?? [];
}

function disconnectTarget(
  self: NodeSlot,
  target: object,
  [count, output, input]: [number, unknown, unknown],
  where: string,
): Array<number> {
  const id = targetId(target);
  if (count === 1) {
    let isFound = false;
    for (const edges of self.edges)
      isFound =
        isEdgeRemoved(edges, (edge) => edge.target === target) || isFound;
    if (!isFound)
      throw invalidAccess(`${where}the given destination is not connected.`);
    return [-1, id];
  }
  const outputIndex = unsignedLong(output);
  const edges = outputEdges(self, outputIndex, where);
  if (count === 2 || !slots.has(target)) {
    if (!isEdgeRemoved(edges, (edge) => edge.target === target))
      throw invalidAccess(
        `${where}output (${outputIndex}) is not connected to the given destination.`,
      );
    return [-1, id, outputIndex];
  }
  const inputIndex = unsignedLong(input);
  const inputs = slot(target).inputs;
  if (inputIndex >= inputs)
    throw indexSize(
      `${where}The input index provided (${inputIndex}) is outside the range [0, ${inputs - 1}].`,
    );
  const isRemoved = isEdgeRemoved(
    edges,
    (edge) => edge.target === target && edge.input === inputIndex,
  );
  if (!isRemoved)
    throw invalidAccess(
      `${where}output (${outputIndex}) is not connected to the input (${inputIndex}) of the destination.`,
    );
  return [-1, id, outputIndex, inputIndex];
}

export class AudioNode extends EventTarget {
  constructor(token?: symbol, init?: NodeInit) {
    if (token !== TOKEN || init == null)
      throw new TypeError("Illegal constructor");
    super();
    const context = contextSlot(init.context);
    if (context == null) throw illegal();
    const host = audioHost();
    const id = host.create(
      context.id,
      init.kind,
      JSON.stringify({
        channelCount: init.channelCount,
        channelCountMode: channelCode("mode", init.channelCountMode),
        channelInterpretation: channelCode(
          "interpretation",
          init.channelInterpretation,
        ),
        ...init.native,
      }),
    );
    const params = new Map<string, AudioParam>();
    const ids = [id];
    const specs = init.params ?? [];
    for (const spec of specs) {
      const param = host.call(id, `param:${spec.name}`, []);
      ids.push(param);
      params.set(spec.name, createParam(param, init.context, spec));
    }
    slots.set(this, {
      id,
      context: init.context,
      name: init.name,
      inputs: init.inputs,
      outputs: init.outputs,
      channelCount: init.channelCount,
      channelCountMode: init.channelCountMode,
      channelInterpretation: init.channelInterpretation,
      edges: Array.from({ length: init.outputs }, () => []),
      params,
      check: init.check ?? (() => {}),
      ids,
    });
    released.register(this, ids);
    if (init.options != null)
      applyChannelOptions(this, init.options, constructing(init.name));
  }

  get context(): object {
    return slot(this).context;
  }

  get numberOfInputs(): number {
    return slot(this).inputs;
  }

  get numberOfOutputs(): number {
    return slot(this).outputs;
  }

  get channelCount(): number {
    return slot(this).channelCount;
  }

  set channelCount(value: unknown) {
    setChannelCount(
      this,
      unsignedLong(value),
      setting("channelCount", "AudioNode"),
    );
  }

  get channelCountMode(): string {
    return slot(this).channelCountMode;
  }

  set channelCountMode(value: unknown) {
    const self = slot(this);
    const text = String(value);
    const mode = COUNT_MODES.find((candidate) => candidate === text);
    if (mode == null) return;
    self.check("mode", mode, setting("channelCountMode", "AudioNode"));
    self.channelCountMode = mode;
    audioHost().call(self.id, "setChannelCountMode", [
      channelCode("mode", mode),
    ]);
  }

  get channelInterpretation(): string {
    return slot(this).channelInterpretation;
  }

  set channelInterpretation(value: unknown) {
    const self = slot(this);
    const text = String(value);
    const interpretation = INTERPRETATIONS.find(
      (candidate) => candidate === text,
    );
    if (interpretation == null) return;
    self.check(
      "interpretation",
      interpretation,
      setting("channelInterpretation", "AudioNode"),
    );
    self.channelInterpretation = interpretation;
    audioHost().call(self.id, "setChannelInterpretation", [
      channelCode("interpretation", interpretation),
    ]);
  }

  connect(
    destination: unknown,
    output: unknown = 0,
    input: unknown = 0,
  ): unknown {
    const self = slot(this);
    const where = executing("connect", "AudioNode");
    atLeast(arguments.length, 1, "AudioNode", "connect");
    const target = destination as object;
    const targetContext =
      destination != null && typeof destination === "object"
        ? contextOfTarget(target)
        : undefined;
    if (targetContext == null)
      throw new TypeError(
        `${where}No function was found that matched the signature provided.`,
      );
    const isNode = slots.has(target);
    const outputIndex = unsignedLong(output);
    const inputIndex = isNode ? unsignedLong(input) : 0;
    if (targetContext !== self.context)
      throw invalidAccess(
        `${where}cannot connect to an ${isNode ? "AudioNode" : "AudioParam"} belonging to a different audio context.`,
      );
    if (outputIndex >= self.outputs)
      throw indexSize(
        `${where}output index (${outputIndex}) exceeds number of outputs (${self.outputs}).`,
      );
    if (isNode) {
      const inputs = slot(target).inputs;
      if (inputIndex >= inputs)
        throw indexSize(
          `${where}input index (${inputIndex}) exceeds number of inputs (${inputs}).`,
        );
    }
    const edges = self.edges[outputIndex] ?? [];
    if (
      edges.every(
        (edge) => !(edge.target === target && edge.input === inputIndex),
      )
    ) {
      edges.push({ target, input: inputIndex });
      audioHost().call(self.id, "connect", [
        targetId(target),
        outputIndex,
        inputIndex,
      ]);
    }
    return isNode ? destination : undefined;
  }

  disconnect(destination?: unknown, output?: unknown, input?: unknown): void {
    const self = slot(this);
    const where = executing("disconnect", "AudioNode");
    const count = arguments.length;
    if (count === 0) {
      for (const edges of self.edges) edges.length = 0;
      audioHost().call(self.id, "disconnect", []);
      return;
    }
    if (typeof destination !== "object" || destination == null) {
      const index = unsignedLong(destination);
      outputEdges(self, index, where).length = 0;
      audioHost().call(self.id, "disconnect", [index]);
      return;
    }
    if (contextOfTarget(destination) == null)
      throw new TypeError(
        `${where}No function was found that matched the signature provided.`,
      );
    audioHost().call(
      self.id,
      "disconnect",
      disconnectTarget(self, destination, [count, output, input], where),
    );
  }
}
idl(AudioNode);
