// Luck. It all comes from the one number ORE's round ended with, which nobody can know before betting closes.
import { put, put32, random, sha256 } from "../builders/lib/fronk";
let seed: StaticArray<u8> | null = null;
/** 0 to n - 1, always the same for the same question in the same round. */
export function luck(who: StaticArray<u8>, what: i32, n: i64): i64 {
  if (!seed) seed = random();
  const b = new StaticArray<u8>(68); put(b, 0, seed!); put(b, 32, who); put32(b, 64, what);
  return i64(load<u64>(changetype<usize>(sha256(b))) % u64(n));
}
export const NOBODY = new StaticArray<u8>(32);
