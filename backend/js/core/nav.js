// Hash navigation shared by main.js and the views.
export function go(path) {
  const next = '#/' + String(path).replace(/^#?\/?/, '');
  if (location.hash === next) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = next;
}
