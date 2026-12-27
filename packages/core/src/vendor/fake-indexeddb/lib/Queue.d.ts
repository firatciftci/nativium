declare class Queue<T> {
  readonly length: number;
  at(index: number): T | undefined;
  indexOf(item: T): number;
  push(item: T): void;
  shift(): T | undefined;
}
export default Queue;
