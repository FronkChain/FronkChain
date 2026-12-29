// How we write ledgers as text.
// Big numbers are written as "123n". Anything else that happens to look like that, such as the
// name 777n, gets a ~ in front so it comes back as what it was.
export const text = v => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? `${x}n` : typeof x === 'string' && /^~*\d+n$/.test(x) ? `~${x}` : x));
const whole = x => { if (x.length > 100) throw new Error('That number can’t be real'); return BigInt(x.slice(0, -1)); }; // reading one with a million digits would keep a node busy
export const parse = s => JSON.parse(s, (_, x) => (typeof x !== 'string' ? x : /^\d+n$/.test(x) ? whole(x) : /^~+\d+n$/.test(x) ? x.slice(1) : x));
