import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface EditorState {
  text: string;
  start: number;
  end: number;
  composition: Array<number> | null;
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

export interface KeyPress {
  key: string;
  shift: boolean;
}

export interface Surrounding {
  before: number;
  after: number;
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

export interface EditHistory {
  undo: boolean;
  redo: boolean;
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
  blur(): void;
  drive(input: EditorInput): void;
  showSelection(view: SelectionView | null): void;
  sync: Event<void, EditorState | null>;
  insert: Event<string, EditorState | null>;
  mark: Event<Marked, EditorState | null>;
  unmark: Event<void, EditorState | null>;
  history: Event<void, EditHistory>;
  undo: Event<void, EditorState | null>;
  copy: Event<void, EditorState | null>;
  cut: Event<void, EditorState | null>;
  paste: Event<string, EditorState | null>;
  redo: Event<void, EditorState | null>;
  region: Event<TextRange, EditorState | null>;
  key: Event<KeyPress, EditorState | null>;
  surrounding: Event<Surrounding, EditorState | null>;
  select: Event<TextRange, EditorState | null>;
  replace: Event<Replacement, EditorState | null>;
  rects: Event<TextRange, Array<Array<number>>>;
  caret: Event<number, Array<number> | null>;
  closest: Event<EditPoint, number | null>;
  press: Event<Press, boolean>;
  drag: Event<HandleDrag>;
  action: Event<string>;
  dismiss: Event<void>;
}

export default defineModule<EditorHost>("sn.editor", {});
