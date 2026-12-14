export const frameHold = {
  isHeld: false,
  moved: new Map<number, number>(),
  request: null as ((callback: FrameRequestCallback) => number) | null,
};

export function holdFrames(isHeld: boolean): void {
  frameHold.isHeld = isHeld;
}

export function unheldFrame(run: () => void): void {
  const request = frameHold.request;
  if (request == null) setTimeout(run, 0);
  else request(run);
}
