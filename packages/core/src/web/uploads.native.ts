import { defineHostModule as defineModule } from "#native/module";

export interface UploadsHost {
  start(
    id: number,
    method: string,
    url: string,
    headers: Array<Array<string>>,
    hasCredentials: boolean,
  ): void;
  write(id: number, data: ArrayBuffer): void;
  end(id: number): void;
}

export default defineModule<UploadsHost>("sn.uploads", {});
