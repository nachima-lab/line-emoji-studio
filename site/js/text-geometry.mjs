const radians = box => (box.rotation ?? 0) * Math.PI / 180;

export function hitTextBox(box, x, y) {
  const dx = x - box.x - box.width / 2, dy = y - box.y - box.height / 2;
  const angle = radians(box), cos = Math.cos(angle), sin = Math.sin(angle);
  return Math.abs(dx * cos + dy * sin) <= box.width / 2 && Math.abs(-dx * sin + dy * cos) <= box.height / 2;
}

export function boundsForTextBox(box) {
  const angle = radians(box), cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  const halfWidth = (box.width * cos + box.height * sin) / 2, halfHeight = (box.width * sin + box.height * cos) / 2;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  return { left: cx - halfWidth, right: cx + halfWidth, top: cy - halfHeight, bottom: cy + halfHeight };
}

export function constrainTextPosition(box, frame) {
  // Keep the center inside the submission frame so at least part of the box remains accessible.
  const inside = (position, size, limit) => Math.max(-2000, Math.min(2000,
    Math.round((Math.min(limit - 1, Math.max(1, position + size / 2)) - size / 2) * 100) / 100));
  return { x: inside(box.x, box.width, frame.width), y: inside(box.y, box.height, frame.height) };
}
