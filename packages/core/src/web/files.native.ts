import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface PickedFiles {
  node: number;
  files: Array<File> | null;
}

export interface FilesHost {
  pick(
    node: number,
    accept: string,
    isMultiple: boolean,
    capture: string | null,
  ): void;
  complete(files: Array<File>): boolean;
  save(file: File): void;
  picked: Event<PickedFiles>;
}

export default defineModule<FilesHost>("sn.files", {});
