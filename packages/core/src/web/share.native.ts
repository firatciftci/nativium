import { defineHostModule as defineModule } from "#native/module";

export interface ShareHost {
  share(
    title: string,
    text: string,
    url: string,
    files: Array<File>,
  ): Promise<boolean>;
  dismiss(): void;
}

export default defineModule<ShareHost>("sn.share", {});
