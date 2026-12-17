const keys = ['x', 'y', 'scale', 'compositionScale', 'edgePlacement', 'artworkPlacement', 'manualPosition', 'textParts'];

export function adjustmentHistory(limit = 10) {
  const past = [], future = [];
  return {
    get backCount() { return past.length; },
    get forwardCount() { return future.length; },
    record(before, after) {
      const changed = keys.filter(key => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null));
      if (!changed.length) return;
      const values = settings => Object.fromEntries(changed.map(key => [key, settings[key]]));
      past.push({ before: values(before), after: values(after) });
      if (past.length > limit) past.shift();
      future.length = 0;
    },
    step(direction, apply) {
      const [from, to, field] = direction === 'back' ? [past, future, 'before'] : [future, past, 'after'];
      const operation = from.at(-1);
      if (!operation || !apply(operation[field])) return false;
      to.push(from.pop());
      return true;
    }
  };
}
