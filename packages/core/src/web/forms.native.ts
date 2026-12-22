import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface FieldBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Suggestion {
  value: string;
  label: string;
}

export interface PickerRequest {
  type: string;
  value: string;
  min: string;
  max: string;
  step: string;
  box: FieldBox;
}

export interface FieldSelection {
  node: number;
  anchor: number;
  focus: number;
}

export interface FieldValue {
  node: number;
  value: string;
}

export interface FieldChoice {
  node: number;
  value: string | null;
}

export interface FormsHost {
  select(node: number, start: number, end: number, direction: string): void;
  showBubble(node: number, message: string, box: FieldBox, limit: number): void;
  hideBubble(node: number): void;
  showSuggestions(
    node: number,
    options: Array<Suggestion>,
    box: FieldBox,
  ): void;
  hideSuggestions(node: number): void;
  openPicker(node: number, request: PickerRequest): void;
  completePicker(value: string | null): boolean;
  selected: Event<FieldSelection>;
  suggested: Event<FieldValue>;
  chosen: Event<FieldChoice>;
}

export default defineModule<FormsHost>("sn.forms", {});
