// Keeps the lines to Solana's servers open between questions. Node closes one after four quiet seconds, and our questions are often
// five or twenty seconds apart. Then each of them begins with saying hello all over again, which takes longer and more data than the question.
const DISPATCHER = Symbol.for('undici.globalDispatcher.1');
export async function keepLines(secs = 55) {
  try {
    await fetch('data:,'); // (Node gets this ready when it's used for the first time)
    const now = globalThis[DISPATCHER]; if (typeof now?.dispatch !== 'function' || typeof now.constructor !== 'function') return false;
    const kept = new now.constructor({ keepAliveTimeout: secs * 1000, keepAliveMaxTimeout: secs * 2000 }); if (typeof kept.dispatch !== 'function') return false;
    globalThis[DISPATCHER] = kept; return globalThis[DISPATCHER] === kept;
  } catch { return false; } // then it goes on as before
}
