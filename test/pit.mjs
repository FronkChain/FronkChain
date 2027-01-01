// One turn of the battle, written a second time and on its own for the preview of the new monsters. test/pit.test.js holds
// the app against it. `lights` gives the tiles a move lights up, 0 to 24.
import { LEVEL, ROSTER as M } from '../src/monsters.js';
const pc = (x, n) => Math.floor(x * n / 100);
export const fresh=m=>({m,hp:M[m].hp,rage:0,guard:0,under:0,burn:0,haunt:0,ice:0,heat:0,toast:0,toastIn:0,pollen:0,sleep:0,grow:0,holes:0,jam:-1,last:-1,streak:0,wool:0,shine:M[m].trick==='shiny'?1:0,rest:0,candles:0,tipsy:0,dizzy:0,aim:0,saved:0,stuck:-1,sharp:0,links:0,beat:0,seed:0,numb:0,teeth:0,keep:0,used:0,clip:M[m].trick==='clip'?3:0});
export const really=(me,foe,i)=>{const m=M[me.m].moves[i],o=foe.last>=0?M[foe.m].moves[foe.last]:null;return m.effect==='copy'&&o&&!['copy','up'].includes(o.effect)?{...o,more:m.more}:m};
const power=(p,me,foe)=>{const a=M[me.m],d=M[foe.m];return p&&Math.max(1,Math.floor(p*a.strength*289*((a.special?a.spa:a.atk)+20)/(((a.special?d.spd:d.def)+20)*10000)))};
const ONCE=['shell','bubble','bubbleplain','under','heal','cool','polish','rage','aim','keep','stun','wish','reload'];
export const turnWith=(lights)=>{
function turn(old,i,tile){
  const tiles=lights(old,i),b=structuredClone(old),s=b.side,o=1-s,me=b.on[s],foe=b.on[o],A=M[me.m],D=M[foe.m],m=really(me,foe,i),e=m.effect,lit=tiles.includes(tile),max=A.hp,wasUnder=me.under,notes=[],out={side:s,m:me.m,foe:foe.m,i,move:A.moves[i].name,tile,tiles,lit,hit:0,healed:0,hurt:0,notes};
  const near=!lit&&e==='near'&&tiles.some(t=>Math.abs(t%5-tile%5)<=1&&Math.abs((t/5|0)-(tile/5|0))<=1),heal=(x,n)=>{if(x.numb)n>>=1;const was=x.hp;x.hp=Math.min(M[x.m].hp,x.hp+n);if(x===me)out.healed+=Math.max(0,x.hp-was)},hurt=(x,n)=>{x.hp-=n;if(x===me)out.hurt+=n;else out.hit+=n};
  const bad=(x,what)=>{if(M[x.m].trick==='compost'){if(x.hp>0)heal(x,pc(M[x.m].hp,7));notes.push(`${M[x.m].name} turns it into health`);return false}if(what)notes.push(what);return true};
  me.guard=me.under=me.keep=me.aim=0;me.stuck=-1;if(b.wind[s])b.wind[s]--;if(A.trick==='fold')me.sharp^=1;if(A.trick==='alarm')me.beat=me.beat%3+1;
  if(e==='pry'){foe.guard=foe.rage=foe.wool=foe.shine=foe.aim=foe.keep=0;b.wind[o]=0}
  if(e==='steal'&&(foe.guard||foe.rage||foe.heat||b.wind[o]||foe.grow>1||foe.shine||foe.wool||foe.candles>1||foe.links>1||foe.aim)){if(foe.rage||foe.heat>1||foe.grow>1||foe.candles>1||foe.links>1||foe.aim)me.rage=1;if(b.wind[o])b.wind[s]=3;foe.guard=foe.rage=foe.heat=foe.grow=foe.shine=foe.wool=foe.candles=foe.links=foe.aim=0;b.wind[o]=0;notes.push('It takes over what the other one had built up')}
  me.streak=me.last===i?me.streak+1:0;me.last=i;me.jam=-1;me.haunt=me.ice=0;
  let p=lit?m.hit:near?Math.floor((m.hit+m.miss)*2/5):m.miss,dealt=0;const mate=e==='finish'&&lit&&foe.hp*100<=40*D.hp,whole=mate||e==='out'&&lit;if(mate)notes.push('Checkmate');
  if(e==='number')p=2*(tile+1);if(e==='pops'){p=9*(tile%5+1);notes.push(`${tile%5+1} ${tile%5?'pops':'pop'}`)}
  const shot=me.clip>0&&!whole&&e!=='freeze'&&e!=='reload';if(shot)me.clip--;
  if(['heal','drink','keep','reload'].includes(e)){heal(me,pc(max,p));if(e==='reload')me.clip=3}
  else if(e==='level'&&lit){const v=(Math.floor(me.hp*1000/max)+Math.floor(foe.hp*1000/D.hp))>>1,mine=Math.max(1,Math.floor(max*v/1000)),theirs=Math.max(1,Math.floor(D.hp*v/1000));if(mine>me.hp)out.healed=mine-me.hp;else out.hurt=me.hp-mine;if(theirs<foe.hp)out.hit=foe.hp-theirs;me.hp=mine;foe.hp=theirs;notes.push('Both now have the same share of their health')}
  else if(p){let n=whole?D.hp:power(p,me,foe);if(me.rage&&!whole)n*=2;if(lit)me.rage=0;
    if(A.trick==='heat')n=pc(n,e==='vent'?60+45*me.heat:100+14*me.heat);if(A.trick==='wick'&&e!=='out')n=pc(n,100+Math.floor(70*(max-me.hp)/max));if(A.trick==='snow')n=pc(n,100+25*Math.min(3,me.streak));
    if(A.trick==='fold'&&me.sharp)n=pc(n,135);if(A.trick==='alarm'&&me.beat===3){n=pc(n,170);notes.push('The alarm goes off')}if(A.trick==='links')n=pc(n,100+8*me.links);
    if(shot)n=pc(n,130);if(e==='wish')n=pc(n,40+28*me.candles);if(e==='spicy'&&foe.burn){n=pc(n,160);notes.push('The burn makes it worse')}if(me.teeth&&!whole)n=pc(n,100-12*me.teeth);
    if(e==='up'&&wasUnder)n=pc(n,190);if(e==='shear'){n=pc(n,100+32*me.wool);me.wool=0}if(e==='cash'&&lit&&me.saved){notes.push(`It pays back ${me.saved} it had saved`);n+=me.saved;me.saved=0}
    n=pc(n,100+15*foe.holes);
    if(e==='delay'){foe.toast+=n;foe.toastIn||=2;notes.push('Toast is on its way')}
    else{const through=e==='pierce';if(through){foe.guard=foe.shine=0;if(lit)foe.wool=0}
      if(foe.wool){n=pc(n,100-13*foe.wool);if(lit)foe.wool=0}if(foe.shine){n=pc(n,50);foe.shine=0}if(D.trick==='fold'&&foe.last>=0&&!foe.sharp&&!through)n=pc(n,65);
      if(foe.under){n=0;notes.push('Nobody’s there')}else if(foe.guard){if(foe.guard===2)hurt(me,pc(n,38));n=pc(n,foe.guard===2?40:35);foe.guard=0;notes.push('Most of it bounces off')}
      n=Math.min(n,foe.hp);if(foe.keep&&n>=foe.hp){n=foe.hp-1;notes.push('It hasn’t reached its best-before date')}dealt=Math.max(0,n);hurt(foe,dealt);
      if(dealt){if(D.trick==='thorn')hurt(me,pc(max,5));if(D.trick==='bank')foe.saved+=pc(dealt,40);if(D.trick==='links'&&lit&&foe.links){foe.links=0;notes.push('The chain breaks')}
        if(D.trick==='spore'&&bad(me,'It breathes in spores')&&++me.pollen>=3){me.pollen=0;me.sleep=1;notes.push(`${A.name} falls asleep`)}}}}
  if(A.trick==='heat'){if(e==='vent')me.heat=0;else if(p&&e!=='cool'){me.heat=Math.min(4,me.heat+1);if(me.heat===4)hurt(me,pc(max,9))}}
  if(e==='wish'){heal(me,pc(max,3*me.candles));me.candles=0}else if(A.trick==='candles')me.candles=Math.min(5,me.candles+1);
  if(A.trick==='links')me.links=Math.min(6,me.links+1);if(A.trick==='sonar'&&!lit){me.aim=5;notes.push('Now it knows where you are')}
  if(e==='drink'){if(++me.tipsy>=3){me.tipsy=0;me.dizzy=2;notes.push('That was one too many')}}else if(me.dizzy){me.dizzy--;if(!lit){hurt(me,pc(max,12));notes.push('It’s so dizzy that it hits itself')}}else if(me.tipsy)me.tipsy--;
  if(e==='drain')heal(me,pc(dealt,55));if(e==='recoil'&&lit)hurt(me,pc(max,10));
  if(e==='trap'){b.trap[o]=1;notes.push('The floor is sharp for the next one')}if(e==='rage')me.rage=1;if(e==='shell')me.guard=2;if(e==='bubble'||e==='bubbleplain')me.guard=1;if(e==='cool'){me.guard=1;me.heat=Math.max(0,me.heat-2);heal(me,pc(max,6))}
  if(e==='wind')b.wind[s]=3;if(e==='burn'&&bad(foe,'It burns'))foe.burn=1;if(e==='haunt'&&bad(foe,'Its next move lights up half as many tiles'))foe.haunt=1;if(e==='freeze'&&bad(foe,'Two rows are closed'))foe.ice=1;
  if(e==='holes'&&bad(foe,'Holes in its armor'))foe.holes=Math.min(3,foe.holes+(lit?2:1));if(e==='under')me.under=1;if(e==='rest')me.rest=1;if(e==='jam'&&foe.last>=0){foe.jam=foe.last;notes.push(`${M[foe.m].moves[foe.last].name} won’t work next turn`)}if(e==='polish')me.shine=1;
  if(e==='aim')me.aim=12;if(e==='keep')me.keep=1;if(e==='seed'&&bad(foe,'A seed takes root'))foe.seed=1;if(e==='numb'&&bad(foe,'It goes numb'))foe.numb=3;if(e==='pull'&&foe.teeth<3&&bad(foe,'It hits softer from now on'))foe.teeth++;
  if(e==='encore'&&foe.last>=0&&foe.jam!==foe.last&&!(M[foe.m].trick==='clip'&&!foe.clip&&!['reload','freeze'].includes(M[foe.m].moves[foe.last].effect))&&!ONCE.includes(M[foe.m].moves[foe.last].effect)){foe.stuck=foe.last;notes.push(`It has to do ${M[foe.m].moves[foe.last].name} again`)}if(e==='stun'&&lit){foe.sleep=1;notes.push('It’s loading, and misses a turn')}
  if(e==='pollen'&&lit&&bad(foe,'A sneeze')&&++foe.pollen>=3){foe.pollen=0;foe.sleep=1}
  if(e==='return'){const L=['burn','holes','pollen','seed','numb','teeth'];if(L.some(k=>me[k])){if(bad(foe,'Everything that was wrong with it is now yours'))for(const k of L)foe[k]=Math.max(foe[k],me[k]);for(const k of L)me[k]=0}}
  if(A.trick==='grow')me.grow=Math.min(8,me.grow+1);if(A.trick==='wool')me.wool=Math.min(4,me.wool+1);if(A.trick==='regrow'&&me.hp>0)heal(me,pc(max,3));
  if(me.toastIn&&--me.toastIn===0){hurt(me,me.toast);me.toast=0}if(me.burn&&me.hp>0)hurt(me,pc(max,6));if(me.seed&&me.hp>0){const n=Math.min(me.hp,pc(max,4));hurt(me,n);if(foe.hp>0)foe.hp=Math.min(D.hp,foe.hp+(foe.numb?n>>1:n))}if(me.numb)me.numb--;
  for(const k of [0,1]){const x=b.on[k];if(x.hp<=0&&M[x.m].trick==='back'&&!x.used){b.on[k]={...fresh(x.m),used:1,hp:M[x.m].hp>>2};notes.push(`${M[x.m].name} comes back`)}}
  const a=b.on[s],f=b.on[o];if(f.hp<=0&&D.trick==='drag')a.hp-=pc(max,22);else if(a.hp<=0&&A.trick==='drag')f.hp-=pc(D.hp,22);
  b.side=o;b.turn++;if(e==='again'&&lit){b.side=s;notes.push('It jumps, and goes again')}else if(f.sleep){f.sleep=0;b.side=s}else if(f.rest){f.rest=0;b.side=s}if(b.side===s&&a.rest)a.rest=0;else if(b.side===s&&a.sleep){a.sleep=0;b.side=o}
  return {b,out}}
return turn};
