// Finds a way through packs of history, from one block to another.

/** Packs by where they start. */
export const byStart = packs => { const m = new Map(); for (const p of packs) { const k = `${p.from}:${p.start}`; (m.get(k) ?? m.set(k, []).get(k)).push(p); } return m; };
/**
 * The first pack of a way from `here` to one of the `goals` (height -> fingerprint), or null. Those that `good` likes
 * are preferred, then packs that were posted early: nobody can backdate a post, and the genuine ones came right away.
 */
export function route(packs, here, goals, allowed = () => true, good = () => true) {
  const map = packs instanceof Map ? packs : byStart(packs), most = Math.max(...goals.keys());
  const rank = p => (p.gift ? 2 : good(p) ? 0 : 1);
  for (const strict of [true, false]) {
    const start = `${here.height}:${here.print}`, first = new Map([[start, null]]), queue = [start];
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i], next = (map.get(at) ?? []).filter(p => allowed(p) && (!strict || rank(p) === 0)).sort((a, b) => rank(a) - rank(b) || b.count - a.count || (a.time ?? 0) - (b.time ?? 0));
      for (const p of next) {
        const height = p.from + p.count, to = `${height}:${p.end}`;
        if (first.has(to) || height > most) continue;
        first.set(to, first.get(at) ?? p);
        if (goals.get(height) === p.end) return first.get(to);
        queue.push(to);
      }
    }
  }
  return null;
}
