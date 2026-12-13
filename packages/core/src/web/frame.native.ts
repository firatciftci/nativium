import type { Event } from "#native/types";
import { defineView } from "#native/view";

export interface FrameMessage {
  data: string;
}

export interface FrameLink {
  url: string;
}

export interface Frame {
  props: { page: Array<string> };
  events: {
    message: Event<FrameMessage>;
    open: Event<FrameLink>;
    navigate: Event<FrameLink>;
  };
  methods: {
    run(script: string): void;
    evaluate(script: string): Promise<string>;
  };
}

export default defineView<Frame>("sn.frame", {
  web: async () => {
    throw new Error("sn.frame exists only in native hosts");
  },
});
