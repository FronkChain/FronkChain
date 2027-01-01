// Fronkonomy: everything there is to do on FronkChain besides having FRONK, as one app. It has no special rights: any other app could do the same.
import * as price from "./prices";
import { early, fail, height, input, left, output, time, wake } from "../builders/lib/fronk";
import { close, start } from "./bank";
import * as battle from "./battle";
import * as farm from "./farm";
import * as fishing from "./fishing";
import * as market from "./market";
import { saveLists } from "./people";
import * as ranch from "./ranch";
import * as pup from "./pup";
import { flush } from "./say";
import * as talk from "./talk";
import { saveTrips } from "./trip";
import * as trips from "./trips";
/** The first byte says what somebody wants to do. Numbers that are in use never change, because people's pages know them. */
export function call(): void {
  start(); const x = input(), what = x.length ? i32(x[0]) : 0;
  switch (what) {
    case 1: fishing.cast(x); break; case 2: fishing.rod(x); break; case 3: fishing.buyBait(x); break; case 4: fishing.give(x); break; case 5: fishing.release(x); break; case 6: fishing.start(x); break; case 7: fishing.stop(x); break;
    case 9: break;                                                  // only wakes it, if it ever overslept
    case 10: battle.move(x); break;
    case 11: farm.farm(x); break; case 12: farm.compost(x); break; case 13: farm.rent(x); break; case 14: farm.cook(x); break; case 15: farm.heap(x); break; case 16: farm.order(x); break; case 17: farm.help(x); break; case 18: farm.putUp(x); break; case 19: farm.give(x); break;
    case 20: pup.feed(x); break; case 21: pup.christen(x); break;
    case 30: market.sell(x); break; case 31: market.unsell(x); break; case 32: market.buy(x); break; case 33: market.offer(x); break; case 34: market.unoffer(x); break; case 35: market.accept(x); break; case 36: market.bid(x); break; case 37: market.wear(x); break;
    case 40: talk.post(x); break; case 41: talk.tip(x); break; case 42: talk.flag(x); break; case 43: talk.paint(x); break; case 44: talk.icon(x); break; case 45: talk.face(x); break;
    case 50: ranch.buyEgg(x); break; case 51: ranch.hatch(x); break; case 52: ranch.feed(x); break; case 53: ranch.playWith(x); break; case 54: ranch.train(x); break; case 55: ranch.call_(x); break; case 56: ranch.race(x); break; case 57: ranch.fight(x); break; case 58: ranch.goodbye(x); break; case 59: ranch.bed(x); break; case 60: ranch.warmMeal(x); break; case 61: ranch.medicine(x); break; case 62: ranch.setFree(x); break; case 63: ranch.little(x); break; case 64: trips.pack(x); break; case 65: trips.charm(x); break; case 66: trips.combine(x); break; case 67: ranch.champion(x); break;
    case 80: price.set(x); break;
    default: fail("there's nothing like that here");
  }
  wake(early() ? height() : height() + 1); save(true);
}
function save(called: bool): void { saveLists(); fishing.save(); farm.saveSky(); battle.saveBattle(); pup.savePup(); market.saveMarket(); talk.saveTalk(); ranch.saveRanch(); saveTrips(); flush(); close(called); }
/** Every block that ORE has a number for. */
function up(): void {
  start(); fishing.begin(); battle.openBattle(); farm.openFarm(); trips.travel(); farm.dawn(); battle.fight(); fishing.reel(); pup.live(); market.evening(); talk.sweep(); ranch.morning();
  // Everybody who cast before midnight counts, even if that takes another block.
  if (time() >= fishing.day().ends && !fishing.waiting() && !ranch.cupOn() && left() > 1000000) { const season = fishing.lastDay(); fishing.dayOver(season); battle.battleDayOver(); farm.farmDayOver(season); ranch.ranchDayOver(season); fishing.turn(season); price.tomorrow(); }
  fishing.runs();                                                   // last: they take whatever room is left, and the rest waits a block
  wake(height() + 1); save(false);
}
export { up as wake };
/** For other apps and for pages that don't read the notes themselves. */
export function view(): void { const x = input(); if (!x.length) return; if (x[0] == 10) { output(battle.board()); return; } if (x[0] == 11) { output(price.list()); return; } const a = fishing.show(x); if (a) output(a); }
