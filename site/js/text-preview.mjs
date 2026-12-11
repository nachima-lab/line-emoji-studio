import { drawTextParts } from './text-render.mjs';
import { constrainTextPosition, hitTextBox } from './text-geometry.mjs';

export function textPreview(plane, canvas, { enabled, read, selection, select, move, showBox }) {
  const ctx = canvas.getContext('2d');
  let base;
  let gesture;
  let frameRequest;
  function restore() {
    cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    canvas.hidden = true;
  }
  function paint(parts, selected) {
    if (!base || !enabled()) return;
    ctx.putImageData(base, 0, 0);
    const boxes = drawTextParts(ctx, parts);
    canvas.hidden = false;
    showBox(boxes.find(box => box.id === selected));
  }
  function draft(parts, selected) {
    cancelAnimationFrame(frameRequest);
    if (parts) frameRequest = requestAnimationFrame(() => paint(parts, selected));
    else {
      restore();
      showBox(read()?.textBoxes?.find(box => box.id === selection()));
    }
  }
  function load(frame, bytes) {
    restore();
    canvas.width = frame.width;
    canvas.height = frame.height;
    base = bytes ? new ImageData(new Uint8ClampedArray(bytes), frame.width, frame.height) : undefined;
  }
  function point(event, frame) {
    const rect = plane.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * frame.width / rect.width,
      y: (event.clientY - rect.top) * frame.height / rect.height };
  }
  function position(event, active) {
    const end = point(event, active.frame);
    return constrainTextPosition({ ...active.box, x: active.box.x + end.x - active.start.x,
      y: active.box.y + end.y - active.start.y }, active.frame);
  }
  plane.addEventListener('pointerdown', event => {
    if (!enabled() || gesture || event.button !== 0 || !base) return;
    const preview = read();
    if (!preview) return;
    const { frame, textBoxes, parts } = preview;
    const start = point(event, frame);
    const hit = textBoxes?.findLast(box => hitTextBox(box, start.x, start.y));
    const box = hit ?? textBoxes?.find(box => box.id === selection());
    if (!box) return;
    if (hit && hit.id !== selection()) select(hit.id);
    gesture = { box, frame, parts, start, id: event.pointerId, clientX: event.clientX, clientY: event.clientY };
    plane.setPointerCapture(event.pointerId);
  });
  function dragged(event, active) {
    return Math.hypot(event.clientX - active.clientX, event.clientY - active.clientY) >= 3;
  }
  plane.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId || !enabled()) return;
    gesture.moved ||= dragged(event, gesture);
    if (!gesture.moved) return;
    const { box } = gesture;
    const delta = position(event, gesture);
    draft(gesture.parts.map(part => part.id === box.id ? { ...part, ...delta } : part), box.id);
  });
  plane.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    const active = gesture;
    gesture = undefined;
    cancelAnimationFrame(frameRequest);
    if (enabled() && (active.moved || dragged(event, active))) {
      const delta = position(event, active);
      paint(active.parts.map(part => part.id === active.box.id ? { ...part, ...delta } : part), active.box.id);
      if (move(delta)) return;
    }
    restore();
  });
  function cancel(event) {
    if (gesture?.id !== event.pointerId) return;
    gesture = undefined;
    restore();
    const preview = read();
    showBox(preview?.textBoxes?.find(box => box.id === selection()));
  }
  plane.addEventListener('pointercancel', cancel);
  plane.addEventListener('lostpointercapture', cancel);
  return { draft, load, restore };
}
