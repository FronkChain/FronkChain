// The rules for public names. Who owns which name is part of the ledger in chain.js.

/** 3 to 20 letters and digits, with at least one letter. An empty name gives yours up. */
export function cleanName(name) {
  const n = String(name ?? '').trim();
  if (n && !/^(?=.*[A-Za-z])[A-Za-z0-9]{3,20}$/.test(n)) throw new Error('Use 3 to 20 letters and numbers, with at least one letter and no spaces or symbols');
  return n;
}
/** Names that look alike count as the same name: capitals, 0 and o, 1 and l and i, 5 and s. */
export const nameKey = name => name.toLowerCase().replace(/0/g, 'o').replace(/[1i]/g, 'l').replace(/5/g, 's');
export const RESERVED = new Set(['founder', 'fronkchain', 'official', 'admin', 'support', 'mywallet', 'nobody'].map(nameKey));
export const HOLD_BLOCKS = 35_000; // about a month that a name you give up is kept from others

/**
 * Words that public names and Fronk's name can't contain, from version 0.10. Lookalike spellings
 * count too. No list catches everything. It is part of the rules, so every node needs the same one.
 * (Shifted by 13 letters, so nobody has to read them here.)
 */
const shifted = words => words.replace(/[a-z]/g, c => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97)).split(' ').map(plainSpelling);
const ANYWHERE = shifted('avttre avttn snttbg xvxr puvax fcvp jrgonpx genaal tbbx enturnq gbjryurnq ornare cnxv ergneq encvfg crqbcuvyr cnrqbcuvyr uvgyre anmv urvyuvgyre juvgrcbjre xxx shpx phag chffl ovgpu juber fyhg fuvg nffubyr onfgneq qvpxurnq pbpxfhpx oybjwbo cbea phzfubg wrexbss zbgures encrure xvyylbhefrys ubybpnhfg');
const ALONE = new Set(shifted('snt qlxr pbba ubzb encr encre pbpx qvpx cravf intvan gvgf obbof nany nahf phz wvmm jnax gjng cvff penc cevpx vfvf xlf qvyqb ubbxre avt fcbbx tlc tlcfl pevccyr gneq crqb frk frkl nff nefr qnza arteb puvanzna erqfxva fdhnj'));
const FINE = shifted('gurencvfg anmve anmven anmvz favttre zvfuvg zvfuvgf pbpxfuvgr zngfhfuvgn fuvgnxr fuvvgnxr fphagubecr fhfcvpvbhf nhfcvpvbhf fcvpr fcvpl ubfcvpr qrfcvpnoyr cnxvfgna cnxvfgnav ergneqnag');
/** The way nameKey does, plus a few more digits that pass for letters. */
function plainSpelling(name) { return nameKey(name).replace(/3/g, 'e').replace(/4/g, 'a').replace(/7/g, 't').replace(/8/g, 'b').replace(/9/g, 'g'); }
export function decent(name) {
  if (/1488/.test(name)) return false;
  // "fuuuck" and "shittt" count as what they mean.
  const spellings = [name, name.replace(/^\d+|\d+$/g, '')].map(plainSpelling);
  return spellings.flatMap(s => [s, s.replace(/(.)\1\1+/g, '$1'), s.replace(/(.)\1\1+/g, '$1$1')]).every(w => {
    if (ALONE.has(w)) return false;
    for (const ok of FINE) w = w.replaceAll(ok, '-');
    return !ANYWHERE.some(bad => w.includes(bad));
  });
}
