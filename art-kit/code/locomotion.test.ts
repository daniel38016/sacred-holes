import {Locomotion,TUNE,wrap} from './locomotion.ts';
import assert from 'node:assert';
// flat floor; platform top y=1.5 for z>20; drop of 6 m for x>30
const H=(x:number,z:number)=>z>20?1.5:x>30?-6:0;
const W={ground(x:number,z:number,y:number,n:any){n[0]=0;n[1]=1;n[2]=0;const g=H(x,z);return g>y+TUNE.step?-Infinity:g},
 slide(p:any,d:any,r:number,h:number,o:any){o.x=p.x+d.x;o.y=p.y+d.y;o.z=p.z+d.z;if(p.y<1.5-TUNE.step&&o.z>20-r){o.z=Math.min(o.z,20-r);return true}if(p.y<-TUNE.step&&o.x<30+r){o.x=30+r;return true}return false},
 ledge(p:any,dx:number,dz:number,reach:number,up:number){return dz>.5&&p.z<20&&p.z+dz*(reach+r0)>20&&1.5-p.y<=up?1.5:null}}; const r0=TUNE.radius;
const I=(o={})=>({x:0,y:0,camYaw:0,sprint:false,jump:false,dodge:false,lockYaw:null as number|null,...o});
const mk=()=>{const l=new Locomotion(W);l.teleport(0,0,0,0);return l};
const run=(l:Locomotion,s:number,i:any,f=(l:Locomotion)=>{},fps=60)=>{for(let k=0;k<Math.round(s*fps);k++){l.update(1/fps,i);f(l)}};
let l=mk();run(l,1,I({y:1}));assert(Math.abs(l.out.speed-TUNE.run)<.05);assert(l.pos.z>4&&Math.abs(l.pos.x)<1e-6);
l=mk();run(l,.6,I({x:1}));assert(l.pos.x<-1,'right on screen is -X at camYaw 0 '+l.pos.x);
l=mk();run(l,1,I({y:1}));let z=l.pos.z;run(l,.5,I());assert(l.out.speed===0);console.log('stop distance',(l.pos.z-z).toFixed(2));
// same result at 30 and 144 fps
const D=[30,60,144].map(f=>{const l=mk();run(l,2,I({y:1,x:.4,sprint:true}),undefined,f);return [l.pos.x,l.pos.z]});console.log('fps drift m',Math.hypot(D[0][0]-D[2][0],D[0][1]-D[2][1]).toFixed(3));assert(Math.hypot(D[0][0]-D[2][0],D[0][1]-D[2][1])<.12);
// roll distance and i-frames
l=mk();let inv=0;l.update(1/60,I({y:1,dodge:true}));assert(l.state==='roll');for(let k=0;k<60&&l.state==='roll';k++){l.update(1/120,I({dodge:true}));if(l.out.invulnerable)inv++}console.log('roll m',l.pos.z.toFixed(2),'i-frames s',(inv/120).toFixed(2));assert(Math.abs(l.pos.z-TUNE.roll.dist)<.25);
l=mk();run(l,.1,I({dodge:true}));assert(l.state==='backstep'&&l.pos.z<0);
// jump height, short hop
const peak=(hold:number)=>{const l=mk();let m=0;run(l,hold,I({jump:true}),l=>m=Math.max(m,l.pos.y));run(l,1.2,I(),l=>m=Math.max(m,l.pos.y));assert(l.state==='ground');return m};console.log('jump',peak(.5).toFixed(2),'hop',peak(.05).toFixed(2));assert(peak(.5)>1.2&&peak(.05)<peak(.5)*.75);
// mantle
l=mk();l.teleport(0,0,17,0);run(l,2,I({y:1}));console.log('mantle y',l.pos.y,'z',l.pos.z.toFixed(1));assert(l.pos.y===1.5);
// glide is slower than falling
const fall=(g:boolean)=>{const l=mk();l.teleport(29,0,0,Math.PI/2);let t=0;while(l.state!=='air')l.update(1/60,I({y:1,camYaw:Math.PI/2}));while(l.pos.y>-6+1e-3&&t<9){l.update(1/60,I({y:1,camYaw:Math.PI/2,jump:g&&t>.1}));t+=1/60}return t};console.log('fall s',fall(false).toFixed(2),'glide s',fall(true).toFixed(2));assert(fall(true)>fall(false)*1.8);
// stamina exhausts and recovers
l=mk();run(l,9,I({y:1,sprint:true,camYaw:Math.PI}));assert(l.stamina<60);run(l,4,I());assert(l.stamina===100);
// lock-on keeps facing
l=mk();run(l,1,I({x:1,lockYaw:0}));assert(Math.abs(l.yaw)<.01&&Math.abs(l.out.strafeX-1)<.05);
// 180 flip time
l=mk();run(l,1,I({y:1}));let t=0;while(Math.abs(wrap(l.yaw-Math.PI))>.1){l.update(1/120,I({y:-1}));t+=1/120}console.log('180 turn s',t.toFixed(2));
// random soak: never NaN, never under the floor
l=mk();let q=I();for(let k=0;k<200000;k++){if(k%7===0)q=I({x:Math.random()*2-1,y:Math.random()*2-1,camYaw:Math.random()*6,sprint:Math.random()<.4,jump:Math.random()<.3,dodge:Math.random()<.2,lockYaw:Math.random()<.2?1:null});l.update(.004+Math.random()*.03,q);assert(Number.isFinite(l.pos.x+l.pos.y+l.pos.z+l.out.lean+l.out.stride+l.yaw));assert(l.pos.y>-6.5);if(Math.abs(l.pos.x)>60||Math.abs(l.pos.z)>60)l.teleport(0,0,0)}
console.log('ALL PASS');
