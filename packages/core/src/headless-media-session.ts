export type HeadlessMediaSessionState = {
  isActive: boolean;
  isPlaying: boolean;
  title: string;
  artist: string;
  album: string;
  artwork: Array<{ src: string; sizes: string; type: string }>;
  actions: Array<string>;
  duration: number;
  position: number;
  rate: number;
};

export type HeadlessMediaSessionCommand = {
  action: string;
  seekTime: number;
  seekOffset: number;
};

export class HeadlessMediaSession {
  private readonly emit: (command: HeadlessMediaSessionCommand) => void;

  readonly states: Array<HeadlessMediaSessionState> = [];

  constructor(emit: (command: HeadlessMediaSessionCommand) => void) {
    this.emit = emit;
  }

  act(command: HeadlessMediaSessionCommand): void {
    this.emit(command);
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      update: (state: HeadlessMediaSessionState) => {
        this.states.push(state);
      },
    };
  }
}
