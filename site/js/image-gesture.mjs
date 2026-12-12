import { placement } from './image-pixels.mjs';

const rounded = value => Math.round(value * 100) / 100;
export const clampScale = scale => Math.min(3, Math.max(.2, rounded(scale)));

export function movePosition(type, frame, settings, dx, dy) {
  if (type !== 'sticker') return { x: rounded(settings.x + dx), y: rounded(settings.y + dy) };
  // Start at the visible position, even if an older saved offset exceeds the limit.
  function axis(total, size, origin, delta, saved, min, max) {
    const center = (total - size) / 2;
    if (!delta) return settings.edgePlacement ? saved : (origin - center) / frame.fit;
    const next = rounded((origin - center) / frame.fit + delta);
    return Math.min((max - center) / frame.fit, Math.max((min - center) / frame.fit, next));
  }
  const { left, right, top, bottom } = frame.travel;
  return { edgePlacement: true, x: axis(frame.width, frame.w, frame.x, dx, settings.x, left, right),
    y: axis(frame.height, frame.h, frame.y, dy, settings.y, top, bottom) };
}

export function dragPosition(type, frame, settings, dx, dy, ratio) {
  return movePosition(type, frame, settings, dx / (ratio * frame.fit), dy / (ratio * frame.fit));
}

export function imageGesture(plane, image, layer, art, type, read, commit, enabled = () => true) {
  const pointers = new Map();
  let gesture;
  let animation;
  const position = event => ({ x: event.clientX, y: event.clientY });
  function distance() {
    const [a, b] = pointers.values();
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function hide() {
    layer.hidden = true;
    image.style.visibility = '';
  }

  function shown(frame, active) {
    const scale = frame.scale / active.frame.scale;
    art.style.transform = 'translate3d(' + (frame.x - active.frame.x) * active.displayRatio + 'px,'
      + (frame.y - active.frame.y) * active.displayRatio + 'px,0) scale(' + scale + ')';
    layer.style.clipPath = 'inset(' + frame.renderInset / frame.height * 100 + '% ' + frame.renderInset / frame.width * 100 + '%)';
    layer.hidden = false;
    image.style.visibility = 'hidden';
  }

  function calculate() {
    const { frame, ratio, pinch, start, settings } = gesture;
    const [location] = pointers.values();
    if (pinch) return { ...gesture.base, scale: clampScale(gesture.base.scale * distance() / pinch) };
    if (location.x === start.x && location.y === start.y) return {};
    return dragPosition(type, frame, settings, location.x - start.x, location.y - start.y, ratio);
  }

  function paint(patch) {
    const { sourceSize, settings } = gesture;
    shown(placement(type, sourceSize, { ...settings, ...patch }), gesture);
  }

  function reset() {
    cancelAnimationFrame(animation);
    animation = 0;
    const ids = [...pointers.keys()];
    pointers.clear();
    for (const id of ids) if (plane.hasPointerCapture(id)) plane.releasePointerCapture(id);
    gesture = undefined;
  }

  plane.addEventListener('pointerdown', event => {
    if (!enabled() || event.button !== 0 || pointers.size >= 2) return;
    if (!gesture) {
      const state = read();
      if (!state || !art.complete || !art.naturalWidth) return;
      const displayRatio = plane.getBoundingClientRect().width / state.frame.width;
      gesture = { ...state, start: position(event), displayRatio, ratio: displayRatio * (state.frame.compositionScale ?? 1) };
    }
    // Freeze any drag already in progress before starting the pinch.
    const base = pointers.size ? { ...gesture.settings, ...calculate() } : null;
    plane.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, position(event));
    if (base) {
      gesture.base = base;
      gesture.pinch = Math.max(1, distance());
    }
  });

  plane.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, position(event));
    if (!animation) animation = requestAnimationFrame(() => {
      animation = 0;
      if (gesture && enabled()) paint(calculate());
    });
  });

  plane.addEventListener('pointerup', event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, position(event));
    if (!enabled()) { reset(); hide(); return; }
    const patch = calculate();
    paint(patch);
    reset();
    if (!commit(patch)) hide();
  });

  function cancel(event) {
    if (!pointers.has(event.pointerId)) return;
    reset();
    hide();
  }
  plane.addEventListener('pointercancel', cancel);
  plane.addEventListener('lostpointercapture', cancel);
  return hide;
}
