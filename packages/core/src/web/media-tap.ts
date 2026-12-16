export const mediaTaps: {
  isMedia: (element: unknown) => boolean;
  tap: (element: unknown) => number;
} = { isMedia: () => false, tap: () => 0 };
