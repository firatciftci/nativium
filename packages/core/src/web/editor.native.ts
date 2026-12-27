import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface EditorState {
  number: number;
  text: string;
  start: number;
  end: number;
  composition: Array<number> | null;
  undo: boolean;
  redo: boolean;
}

export interface EditorTraits {
  inputmode: string | null;
  enterkeyhint: string | null;
  autocapitalize: string | null;
  autocorrect: string | null;
  spellcheck: string | null;
}

export interface EditorInput {
  key: string | null;
  text: string;
  marked: Array<string>;
}

export interface Marked {
  text: string;
  start: number;
  end: number;
}

export interface TextRange {
  start: number;
  end: number;
}

export interface Typed {
  state: number;
  replaced: Array<number> | null;
}

export interface KeyPress {
  key: string;
  shift: boolean;
}

export interface Replacement {
  start: number;
  end: number;
  text: string;
}

export interface EditPoint {
  x: number;
  y: number;
}

export interface HighlightPiece {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SelectionCaret {
  rect: Array<number>;
  color: string;
}

export interface SelectionView {
  pieces: Array<HighlightPiece>;
  handles: Array<Array<number>> | null;
  menu: Array<string> | null;
  text: string;
  caret: SelectionCaret | null;
}

export interface Press {
  x: number;
  y: number;
  claimed: boolean;
}

export interface HandleDrag {
  handle: string;
  x: number;
  y: number;
  phase: string;
}

export interface EditorHost {
  focus(traits: EditorTraits, state: EditorState | null): void;
  update(state: EditorState): void;
  answer(state: EditorState | null): void;
  blur(): void;
  drive(input: EditorInput): void;
  showSelection(view: SelectionView | null): void;
  typed: Event<Typed>;
  insert: Event<string>;
  mark: Event<Marked>;
  unmark: Event<void>;
  undo: Event<void>;
  redo: Event<void>;
  copy: Event<void>;
  cut: Event<void>;
  paste: Event<string>;
  region: Event<TextRange>;
  key: Event<KeyPress>;
  surrounding: Event<TextRange>;
  select: Event<TextRange>;
  replace: Event<Replacement>;
  rects: Event<TextRange, Array<Array<number>>>;
  caret: Event<number, Array<number> | null>;
  closest: Event<EditPoint, number | null>;
  press: Event<Press, boolean>;
  drag: Event<HandleDrag>;
  action: Event<string>;
  dismiss: Event<void>;
}

export default defineModule<EditorHost>("sn.editor", {});
