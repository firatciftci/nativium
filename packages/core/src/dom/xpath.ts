import { reportFamily } from "#native/linked";
import { SNDocument } from "#renderer";
import { part } from "#web/parts";
import "#web/dom-parts";

const MEMBERS = [
  ["createExpression", 1],
  ["createNSResolver", 1],
  ["evaluate", 2],
] as const;

export function installXPath(): void {
  for (const [name, length] of MEMBERS) {
    const value = {
      [name](this: unknown, ...args: Array<unknown>): unknown {
        reportFamily("xpath");
        const member = part("xpath").members.get(name);
        if (member == null) throw new TypeError("Illegal invocation");
        return Reflect.apply(member, this, args);
      },
    }[name];
    Object.defineProperty(value, "length", { value: length });
    Object.defineProperty(SNDocument.prototype, name, {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    });
  }
}
