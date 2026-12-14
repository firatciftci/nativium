export const frameHold = {
  isHeld: false,
  holds: 0,
  moved: new Map<number, number>(),
  request: null as ((callback: FrameRequestCallback) => number) | null,
};

export function holdFrames(isHeld: boolean): void {
  frameHold.holds = Math.max(0, frameHold.holds + (isHeld ? 1 : -1));
  frameHold.isHeld = frameHold.holds > 0;
}

export function unheldFrame(run: () => void): void {
  const request = frameHold.request;
  if (request == null) setTimeout(run, 0);
  else request(run);
}
