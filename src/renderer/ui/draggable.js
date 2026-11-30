// Makes a floating card movable by its header (.insp-head). The position is remembered in this
// browser and always kept inside the view it floats over: when the view is narrower than when the
// card was put there (a smaller window, the Objects list open), the card is shown at the edge, and
// it goes back to its place when there's room again.
export function makeDraggable(el, { key, handle = '.insp-head' }) {
  const STORE = 'dabblecad.card.' + key;
  let pos = null;   // where the person put it (kept as is; only where it's shown is clamped)
  try {
    const p = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (p && Number.isFinite(p.left) && Number.isFinite(p.top)) pos = p;
  } catch { pos = null; }
  let watched = null;
  const view = () => el.offsetParent || el.parentElement;
  // the card may be made before it's put in its view: watch the view's size once it has one
  const watch = () => {
    const parent = el.parentElement;
    if (!parent || parent === watched || !window.ResizeObserver) return;
    watched = parent;
    new ResizeObserver(() => apply()).observe(parent);
  };
  const shown = () => {
    const parent = view();
    const pw = parent ? parent.clientWidth : 0, ph = parent ? parent.clientHeight : 0, w = el.offsetWidth || 262;
    if (!(pw > 0) || !(ph > 0)) return null;   // not laid out yet (hidden, or not in the page)
    return {
      left: Math.min(Math.max(0, pos.left), Math.max(0, pw - w)),
      top: Math.min(Math.max(0, pos.top), Math.max(0, ph - 48)),
    };
  };
  const apply = () => {
    watch();
    if (!pos) return;
    const at = shown();
    if (!at) return;
    el.style.left = at.left + 'px'; el.style.top = at.top + 'px'; el.style.right = 'auto';
    el.style.maxHeight = `calc(100% - ${at.top + 14}px)`;
  };
  apply();
  // made before being put in its view (the 3D and Slicer inspectors): place it once it's there
  if (!el.parentElement) requestAnimationFrame(function wait() { if (el.isConnected) apply(); else requestAnimationFrame(wait); });
  window.addEventListener('resize', () => apply());
  el.addEventListener('pointerdown', (e) => {
    const head = e.target.closest && e.target.closest(handle);
    if (e.button !== 0 || !head || !el.contains(head) || e.target.closest('button, input, select, textarea, a')) return;
    e.preventDefault();
    const parent = view(), pr = parent.getBoundingClientRect(), er = el.getBoundingClientRect();
    const dx = e.clientX - er.left, dy = e.clientY - er.top;
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    el.classList.add('dragging');
    const move = (ev) => { pos = { left: ev.clientX - pr.left - dx, top: ev.clientY - pr.top - dy }; apply(); pos = shown() || pos; };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      el.classList.remove('dragging');
      try { localStorage.setItem(STORE, JSON.stringify(pos)); } catch { /* ignore */ }
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
}
