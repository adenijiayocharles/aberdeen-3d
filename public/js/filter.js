// The route filter's choices. A line is identified by operator and number, as numbers repeat between operators.
export const lineKey = bus => `${bus.operator}|${bus.line}`;

// [{ value, label }] for the lines of the live buses, plus the chosen one if none of its buses is reporting
export function lineOptions(buses, chosen = '') {
  const lines = new Map(buses.map(b => [lineKey(b), { operator: b.operator, line: String(b.line), live: true }]));
  if (chosen && !lines.has(chosen)) {
    const [operator, line] = chosen.split('|');
    lines.set(chosen, { operator, line, live: false });
  }
  const numbers = [...lines.values()].map(l => l.line);
  return [...lines].sort(([, a], [, b]) => a.line.localeCompare(b.line, 'en', { numeric: true }) || String(a.operator).localeCompare(String(b.operator)))
    .map(([value, l]) => ({ value, label: l.line + (numbers.filter(n => n === l.line).length > 1 ? ` (${l.operator})` : '') + (l.live ? '' : ' · none live') }));
}
