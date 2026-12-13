<script module>
  const view$ = {};

  export function connect$(attach) {
    view$.attach = attach;
  }
</script>

<script>
  let { level = $bindable(), tone, caption, onsettle, oncheck, ontapped, ...attributes$ } = $props();
  const ref$ = view$.attach.ref();
  export function nudge(...args) {
    return ref$.nudge(...args);
  }
  export function measure(...args) {
    return ref$.measure(...args);
  }
</script>

<div {...attributes$} {@attach view$.attach(() => ({ level, tone, caption, onsettle: (detail) => { level = detail.level; return onsettle?.(detail); }, oncheck, ontapped }), ref$)}></div>
