import type { Spec } from "@nativium/core/internal/specs";

export function viewComponent(spec: Spec): string {
  const { view } = spec;
  if (view == null) throw new Error(`${spec.name} isn't a view`);
  const declared = [
    ...view.props.map((prop) =>
      prop.bindable == null ? prop.name : `${prop.name} = $bindable()`,
    ),
    ...view.events.map((event) => `on${event.name.toLowerCase()}`),
    "...attributes$",
  ];
  const passed = [
    ...view.props.map((prop) => prop.name),
    ...view.events.map((event) => {
      const handler = `on${event.name.toLowerCase()}`;
      const bound = view.props.filter((prop) => prop.bindable === event.name);
      if (bound.length === 0) return handler;
      const writes = bound
        .map((prop) => `${prop.name} = detail.${prop.name};`)
        .join(" ");
      return `${handler}: (detail) => { ${writes} return ${handler}?.(detail); }`;
    }),
  ];
  const methods = view.methods.map(
    (method) =>
      `  export function ${method.name}(...args) {\n    return ref$.${method.name}(...args);\n  }\n`,
  );
  return `<script module>\n  const view$ = {};\n\n  export function connect$(attach) {\n    view$.attach = attach;\n  }\n</script>\n\n<script>\n  let { ${declared.join(", ")} } = $props();\n  const ref$ = view$.attach.ref();\n${methods.join("")}</script>\n\n<div {...attributes$} {@attach view$.attach(() => ({ ${passed.join(", ")} }), ref$)}></div>\n`;
}
