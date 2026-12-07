import * as T from './vendor/three.module.js';
import {V,Q,DEG,clamp,smooth,track,relQ,createSurfaceProbe} from './traversal-pose.js';
// Fitting the traversals (docs/tactics/NATURAL-TRAVERSAL.md) to every mammal. The keys were written on the horse.
// All the mammals share its skeleton except the pig foreman (shorter legs, lower hips), but their surfaces differ:
// tails, horns, ears, snouts, bellies and kit. A hips key held up by the legs is scaled to the character's own legs,
// a key hanging from the hands keeps the shoulders where the horse's were, and the rest is fitted by clearance
// against the character's real, skinned surface.
// front and half: how far the torso's surface reaches ahead of the hips and to either side at rest (points riding the
// hips or spine).
export const AUTHORED=Object.freeze({hips:.80,leg:.67,shoulder:1.19,front:.208,half:.256});
export function bodyFit(body,probe){
 const d={hips:body.at0('hips').y,leg:body.L[1].thigh+body.L[1].shin,shoulder:body.at0('upperArm1').y,ankle:body.at0('hoof1').y,front:-Infinity,half:0};
 probe.update();for(let i=0;i<probe.count;i++){const b=probe.boneNames[probe.bone[i]];if((b==='hips'||b==='spine')&&!/tail/.test(probe.names[probe.part[i]])){d.front=Math.max(d.front,probe.x[i]);d.half=Math.max(d.half,Math.abs(probe.z[i]));}}
 return {...d,
  // A body deeper in front than the horse's (the pigs) stands back that much while it faces the obstacle, feet and all.
  back:Math.max(0,d.front-AUTHORED.front),
  // A body wider than the horse's keeps that much farther from a wall it moves along.
  wide:Math.max(0,d.half-AUTHORED.half),
  // A hips height held up by the legs: the same crouch on this character's legs.
  stand:y=>d.hips-(AUTHORED.hips-y)*d.leg/AUTHORED.leg,
  // A hips height hanging from the hands: the shoulders where the horse's were.
  hang:y=>y-((d.shoulder-d.hips)-(AUTHORED.shoulder-AUTHORED.hips)),
  // Where a hoof stands at rest, moved dx along the crossing.
  foot:(s,dx=0)=>{const p=body.at0('hoof'+s);return [p.x+dx,p.y,p.z];}};
}
// Tails are meshes named "tail" that ride the hips rigidly. They bend about the root as the game's tower tuck does
// (tower-tail-tuck.js): the root stays on the rump and the turn grows along the tail. pitch turns about the body's
// side axis (bind +Z: positive tips the tail up over the back), yaw about its up axis (bind +Y), in radians.
// The bend's reach grows along the tail from the hips joint; where it is under a third is the root, which does not turn:
// it counts as the body (isRoot), and the window's roll, the seat and the trunk's fit find it where it is played (turned
// a third of the way at its edge, the skunk's plume root rose 2.2 to 3 cm off the floor as the body lay back on it in
// the window's roll, which turns about it, and the phantom-wrench rig found nothing under the body). The turn grows
// from the root's edge, so the base just beyond, turned less than half the way, cannot get far out of anything's way
// either: it is fitted out of the obstacles alone (the roll reads every second point of the body: the bull's rocking
// seat put a root point between them 3.1 cm in). The rest of the tail is fitted at every point (at every third, the
// bull's coarse tube hid its underside, 2.2 cm in the floor as it rose). The tail keeps out of the body too (fleshDepth),
// and what the fit leaves of it in the floor or an obstacle the play presses flat against it (squash): the tail is
// flexible, the body is not. restore() puts the surface back exactly.
const ROOT=.35;
// How near a tail at rest another part's point may lie and still be what the tail grows out of: the clothes it comes
// out through (createTailBend, attachedOf).
const ATTACH=.01;
// How far outside a tail's box at rest a body point, turned back, may lie and still be looked up in the tail's volume
// (fleshDepthAt): farther, it is more than 12 cm off the tail (the grid's distances are within a cell), past anything the
// planner tells apart (its GAP and NEAR, the margin's cap, a group's 5 cm).
const FAR=.15;
// The press (createTailBend's squash) on or off: the tests play a frame both ways to see what the press adds to how far
// a point moves in it (round 2: squash's faces flipped, points jumping up to 14.5 cm in a frame).
export const TAIL_PRESS={on:true};
// The planner's rows (planTail: the floor's and the obstacle's, D, and the body's, DA) are read only where an entry can
// come up to -NEAR, below which every entry plans alike (fleshTable, the floor row's eighths and through's cut). With
// check on, each row is read in full as well, as it was before those cuts, and the two compared entry by entry: read
// counts the entries, parted those that differ where either is above -NEAR, below those that differ where both are at
// or below it (the cuts at work); and every depth read in the body's columns (axesDepth, depths) is read again part by
// part as before (axesDepthAll), depthsParted counting those that differ. The tests build crossings so.
export const TAIL_TABLE={check:false,read:0,parted:0,below:0,depths:0,depthsParted:0};
const tableCheck=(a,b,near)=>{for(let c=0;c<a.length;c++){TAIL_TABLE.read++;if(Object.is(a[c],b[c]))continue;if(a[c]>-near||b[c]>-near)TAIL_TABLE.parted++;else TAIL_TABLE.below++;}};
// A tail's way out from its root against an obstacle's box, for pressing it out of the box (squash) and for the planner
// (through): the centre of its fitted points in each BAND of distance from the pivot at rest, from the pivot outward.
// Where that way goes into the box, or through it between two centres, every point of the tail from there out that lies
// behind the box on the box's side of the face it went in by, within the box's other extents (its shadow), goes back
// onto that face, until the way comes back out by it. Elsewhere a point behind the wall from its band's centre beside
// it, within its other extents, goes onto the centre's side (the ring of a plume whose centre lay before the window's
// sill wall reached through it); past a box whose band's centre lies above or below it, a point stays (a ring hanging
// past the wall's edge hangs). A point inside the box goes out along the line from a point R of the box (fanPress). R
// lies on the far side, the one the point may not go out by (across the wall from the side its band's way went in by,
// if it went in by a side; else from its band's centre beside the wall; else from the pivot), a wall's thickness in
// from the top (and from the bottom of a box clear of the floor; in one shorter than two thicknesses, at its middle
// height), so the line leaves by the top, the bottom or the near side, never the far one; a point deeper than R goes
// straight out to the near side. Either side open, R lies on the middle line half a thickness in, and a point deeper
// than R goes to the nearer side. A box's faces here are its two sides across the wall (x), its top, and the bottom of
// a box clear of the floor; its ends are not, and along the wall it has none, for the wall goes on past the tile's edge
// (the skunk's plume curled round the window box's end, its ring through the sill wall). Pressed point by point through
// the nearest face, a point through the 16 cm wall was left past it and the plume spanned the wall (the skunk's climb's
// end, 77 points up to 8.2 cm past its far face), and points flipped between faces from frame to frame (round 2 of the
// review). In a box at least two thicknesses tall this press puts a point inside it on a face it may go out by at up to
// 1.41 times its distance to the nearest of them, the least a press with no jump there can (round 4 of the review); a
// shorter one clear of the floor, which no obstacle is, takes more the thinner it is (1.89 times at 20 cm tall, 3.35 at
// 10, 6.48 at 5). It breaks in four places.
// Where a point crosses the far face, which it reaches only through the wall: on the face a point within a wall's
// thickness of the top or the bottom goes along it to them, one between straight across to the near face; past the face
// a point stays, or goes back to the near face behind a band's way in, up to 22.6 cm (the wall's thickness times 1.41)
// from where it went on the face (the skunk's plume leaving the window's lintel by its far face in the window's last
// 10 ms: six points 0.8 to 2.3 cm above its bottom, each let go at once). At R itself. Either side open, at the middle
// line, where a point deeper than R changes sides. And where the side a point may not go out by changes under it (its
// band's way going in by a side or not, its band's centre or the pivot crossing a side), R moves: up to 22.6 cm for a
// point near R (the pig foreman's window at 1.368 s, 0.03 cm). Near R it is steep: at the low wall's end points go out
// up to 2.9 times as far as their bend moves them (7.9 cm from R), and the press changes up to 1.78 cm in a millisecond
// there (a point 8.9 cm from R, 2.5 times; 0.02 in 10 µs). Outside a box, a band's way going in or out changes its
// points' press at once (no crossing shows it over 0.3 cm). To the nearest face but the side across the wall, a point
// at a corner's diagonal flipped (the skunk's low wall's landing, 4.9 cm in a millisecond); to the face its band's way
// went in by, a whole band turned at once, and the face itself turned at a corner (the window's end 12.9 cm, the low
// wall's 14.8: round 3).
const BAND=.02;
// the face (0 the -x side, 1 the +x side, 2 the bottom of a box clear of the floor, 3 the top) whose plane lies
// farthest between a point outside the box and the box: the side the point lies on
const sideOf=(b,x,y)=>{let f=0,s=b.min[0]-x,t;if((t=x-b.max[0])>s){s=t;f=1;}if(b.min[1]>0&&(t=b.min[1]-y)>s){s=t;f=2;}if((t=y-b.max[1])>s)f=3;return f;};
const inBox=(b,x,y)=>x>b.min[0]&&x<b.max[0]&&(b.min[1]<=0||y>b.min[1])&&y<b.max[1];
// the face nearest a point inside the box (the way out of a pivot that lies inside it)
const nearestFace=(b,x,y)=>{let f=0,s=x-b.min[0],t;if((t=b.max[0]-x)<s){s=t;f=1;}if(b.min[1]>0&&(t=y-b.min[1])<s){s=t;f=2;}if((t=b.max[1]-y)<s)f=3;return f;};
// whether the way from one centre to the next, both outside the box, passes through it between them
const crosses=(b,ax,ay,az,x,y,z)=>{const lo=b.min[1]>0?b.min[1]:-Infinity;
 if((ax<b.min[0]&&x>b.max[0])||(ax>b.max[0]&&x<b.min[0])){const yc=ay+((b.min[0]+b.max[0])/2-ax)/(x-ax)*(y-ay);return yc<b.max[1]&&yc>lo;}
 if(b.min[1]>0&&((ay<b.min[1]&&y>b.max[1])||(ay>b.max[1]&&y<b.min[1]))){const xc=ax+((b.min[1]+b.max[1])/2-ay)/(y-ay)*(x-ax);return xc>b.min[0]&&xc<b.max[0];}
 return false;};
// the way out against a box: out[i] the face band i went in by, -1 where its way is clear of the box (C: the bands'
// centres from the pivot (px, py, pz) out, NaN for a band with no point, which keeps the way as it was)
const spineWalk=(b,px,py,pz,C,nb,out)=>{let e=-1,qx=px,qy=py,qz=pz;
 for(let i=0;i<nb;i++){const x=C[3*i];if(x!==x){out[i]=e;continue;}const y=C[3*i+1],z=C[3*i+2];
  if(e<0){if(inBox(b,x,y))e=inBox(b,qx,qy)?nearestFace(b,qx,qy):sideOf(b,qx,qy);else if(crosses(b,qx,qy,qz,x,y,z))e=sideOf(b,qx,qy);}
  else if(!inBox(b,x,y)&&sideOf(b,x,y)===e)e=-1;
  out[i]=e;qx=x;qy=y;qz=z;}};
// where a point goes against a box (pointFace: the face it lands on, f, and the point, x and y) and how far: inside the
// box along the line from R (fanPress), behind it onto a face's plane (shadowDepth; negative where it lies before the
// face); -Infinity where it goes nowhere
const pointFace={f:-1,x:0,y:0};
const onFace=(b,f,x,y)=>{pointFace.f=f;pointFace.x=f===0?b.min[0]:f===1?b.max[0]:x;pointFace.y=f===2?b.min[1]:f===3?b.max[1]:y;};
const fanPress=(b,near,x,y)=>{const x0=b.min[0],x1=b.max[0],y0=b.min[1],y1=b.max[1],raised=y0>0,w=near>=0?x1-x0:(x1-x0)/2,mid=raised?(y0+y1)/2:-Infinity;
 const rx=near===1?x0:near===0?x1:(x0+x1)/2,top=Math.max(y1-w,mid),bot=raised?Math.min(y0+w,mid):-Infinity,ry=y>top?top:y<bot?bot:NaN;
 if(ry===ry){const dx=x-rx,dy=y-ry;let t=Infinity,f=-1;if(dy>0){t=(y1-ry)/dy;f=3;}else if(dy<0){t=(y0-ry)/dy;f=2;}
  if(dx>0&&near!==0){const u=(x1-rx)/dx;if(u<t){t=u;f=1;}}else if(dx<0&&near!==1){const u=(x0-rx)/dx;if(u<t){t=u;f=0;}}
  if(t<Infinity){const ex=rx+t*dx,ey=ry+t*dy;pointFace.f=f;pointFace.x=ex;pointFace.y=ey;return Math.hypot(ex-x,ey-y);}}
 const g=near>=0?near:x-x0<=x1-x?0:1;onFace(b,g,x,y);return g?x1-x:x-x0;};
const pressDepth=(b,st,C,s,px,py,x,y,z)=>{const e=st[s],cx=C[3*s],qx=cx===cx?cx:px,side=qx<b.min[0]?0:qx>b.max[0]?1:-1;
 if(inBox(b,x,y))return fanPress(b,e===0||e===1?e:side>=0?side:px<b.min[0]?0:px>b.max[0]?1:-1,x,y);
 if(e>=0){const d=shadowDepth(b,e,x,y,z);onFace(b,e,x,y);return d;}
 if(side<0){pointFace.f=-1;return -Infinity;}const d=shadowDepth(b,side,x,y,z);onFace(b,side,x,y);return d;};
// how far a point lies on the box's side of face f within the box's other extents (in it or in its shadow; negative
// before the face), -Infinity outside those extents; along the wall (z) without end
const shadowDepth=(b,f,x,y,z)=>{
 if(f<2){if(y>=b.max[1]||(b.min[1]>0&&y<=b.min[1]))return -Infinity;return f===0?x-b.min[0]:b.max[0]-x;}
 if(x<=b.min[0]||x>=b.max[0])return -Infinity;return f===2?y-b.min[1]:b.max[1]-y;};
const FACE_N=[[-1,0,0],[1,0,0],[0,-1,0],[0,1,0]];
// For the planner's table (through with a cut): whether any point within r of band s's centre (C, in the world) can
// press more than cut out of box b, as pressDepth reads it: one that can lie in the box (its height lifted to the
// floor, as through lifts it) can; else every point of the band goes by the band's one face (the one its way went in
// by, e, or the side its centre lies on; none, -Infinity), its depth past that face's plane no more than the sphere's,
// and -Infinity outside the face's other extents.
const bandReach=(b,e,C,s,r,cut)=>{const cx=C[3*s],cy=C[3*s+1],x0=cx-r,x1=cx+r,ylo=Math.max(0,cy-r),yhi=Math.max(0,cy+r),raised=b.min[1]>0;
 if(x1>b.min[0]&&x0<b.max[0]&&(!raised||yhi>b.min[1])&&ylo<b.max[1])return true;
 const f=e>=0?e:cx<b.min[0]?0:cx>b.max[0]?1:-1;if(f<0)return false;
 if(f<2){if(ylo>=b.max[1]||(raised&&yhi<=b.min[1]))return false;return (f===0?x1-b.min[0]:b.max[0]-x0)>cut;}
 if(x1<=b.min[0]||x0>=b.max[0])return false;return (f===2?yhi-b.min[1]:b.max[1]-ylo)>cut;};
// Each grid bend's core points' box (min x, y, z, max x, y, z), for fleshTable: a bend whose box lies past the body's
// padded box (bodyAxes' box) has every core point past it, where axesDepth reads -1.
const coreBoxes=(t,GB)=>{const out=new Float64Array(6*GB.length);GB.forEach((G0,c)=>{const b=out.subarray(6*c,6*c+6);b.set([Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]);for(const k of t.core)for(let a=0;a<3;a++){const v=G0[3*k+a];if(v<b[a])b[a]=v;if(v>b[3+a])b[3+a]=v;}});return out;};
// Each band's reach about its centre (C0, as centresOf keeps it) over a grid bend's fitted points (pts), at the most.
const bandRadii=(t,C0,pts)=>{const r=new Float64Array(t.nb);for(let k=0;k<t.sample.length;k++){const s=t.sband[k],d=Math.hypot(pts[3*k]-C0[3*s],pts[3*k+1]-C0[3*s+1],pts[3*k+2]-C0[3*s+2]);if(d>r[s])r[s]=d;}return r;};
// each point's band and each fitted point's, by its distance from the pivot at rest (nb bands)
const bandsOf=(base,pivot,sample,n,len)=>{const nb=Math.floor(len/BAND)+1,vband=new Uint16Array(n);
 for(let i=0;i<n;i++)vband[i]=Math.min(nb-1,Math.floor(Math.hypot(base[3*i]-pivot.x,base[3*i+1]-pivot.y,base[3*i+2]-pivot.z)/BAND));
 return {nb,vband,sband:Uint16Array.from(sample,i=>vband[i])};};
// the bands' centres of N points (x, y, z), NaN for a band with none
const centresOf=(sband,nb,pts,N,out=new Float32Array(3*nb))=>{const cnt=new Uint16Array(nb);out.fill(0);
 for(let k=0;k<N;k++){const s=sband[k];out[3*s]+=pts[3*k];out[3*s+1]+=pts[3*k+1];out[3*s+2]+=pts[3*k+2];cnt[s]++;}
 for(let s=0;s<nb;s++)if(cnt[s]){out[3*s]/=cnt[s];out[3*s+1]/=cnt[s];out[3*s+2]/=cnt[s];}else out[3*s]=out[3*s+1]=out[3*s+2]=NaN;return out;};
// A tail's volume at rest, for keeping the body out of it (createTailBend, fleshDepth): a signed distance grid over its
// mesh in the mesh's own space, negative inside, in metres, its cells 1 cm or as large as keeps them to 150,000. A cell
// is inside by the parity of a line's crossings of the mesh through its centre, along each axis in turn, two of the
// three agreeing (a line through an edge counts it twice and costs the cell one vote, not its side); its distance is to
// the nearest cell of the other side (Felzenszwalb and Huttenlocher's exact transform, an axis at a time), less half a
// cell, the surface lying between the two. Every tail on the eleven is closed: each edge joins two triangles.
function tailVolume(pos,index,pad=.08){
 const n=pos.length/3,lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<n;i++)for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],pos[3*i+a]);hi[a]=Math.max(hi[a],pos[3*i+a]);}
 const ext=hi.map((v,a)=>v-lo[a]+2*pad),h=Math.max(.01,Math.cbrt(ext[0]*ext[1]*ext[2]/15e4)),min=lo.map(v=>v-pad),N=ext.map(e=>Math.ceil(e/h)+1),cells=N[0]*N[1]*N[2];
 const c=[0,0,0],at=()=>(c[2]*N[1]+c[1])*N[0]+c[0],tri=[];
 if(index)for(let f=0;f<index.length;f+=3)tri.push([index[f],index[f+1],index[f+2]]);else for(let f=0;f<n;f+=3)tri.push([f,f+1,f+2]);
 const votes=new Uint8Array(cells);
 for(let a=0;a<3;a++){const u=(a+1)%3,w=(a+2)%3,hits=new Map();
  for(const [i0,i1,i2] of tri){const u0=pos[3*i0+u],w0=pos[3*i0+w],u1=pos[3*i1+u],w1=pos[3*i1+w],u2=pos[3*i2+u],w2=pos[3*i2+w],det=(u1-u0)*(w2-w0)-(u2-u0)*(w1-w0);if(Math.abs(det)<1e-14)continue;
   for(let iu=Math.max(0,Math.ceil((Math.min(u0,u1,u2)-min[u])/h));iu<=Math.min(N[u]-1,Math.floor((Math.max(u0,u1,u2)-min[u])/h));iu++)for(let iw=Math.max(0,Math.ceil((Math.min(w0,w1,w2)-min[w])/h));iw<=Math.min(N[w]-1,Math.floor((Math.max(w0,w1,w2)-min[w])/h));iw++){
    const U=min[u]+iu*h,W=min[w]+iw*h,l1=((U-u0)*(w2-w0)-(u2-u0)*(W-w0))/det,l2=((u1-u0)*(W-w0)-(U-u0)*(w1-w0))/det;if(l1<0||l2<0||l1+l2>1)continue;
    const key=iw*N[u]+iu;let L=hits.get(key);if(!L)hits.set(key,L=[]);L.push(pos[3*i0+a]+l1*(pos[3*i1+a]-pos[3*i0+a])+l2*(pos[3*i2+a]-pos[3*i0+a]));}}
  for(const [key,xs] of hits){xs.sort((p,q)=>p-q);c[u]=key%N[u];c[w]=(key-c[u])/N[u];let k=0;for(let i=0;i<N[a];i++){const X=min[a]+i*h;while(k<xs.length&&xs[k]<X)k++;if(k&1){c[a]=i;votes[at()]++;}}}}
 const inside=votes.map(v=>v>=2?1:0),BIG=1e20,L=Math.max(...N),g=new Float64Array(L),d=new Float64Array(L),v=new Int32Array(L),z=new Float64Array(L+1);
 // squared distances, in cells, to the nearest cell whose side is side
 const edt=side=>{const f=new Float64Array(cells);for(let i=0;i<cells;i++)f[i]=inside[i]===side?0:BIG;
  for(let a=0;a<3;a++){const u=(a+1)%3,w=(a+2)%3,step=a===0?1:a===1?N[0]:N[0]*N[1],n1=N[a];
   for(let iu=0;iu<N[u];iu++)for(let iw=0;iw<N[w];iw++){c[a]=0;c[u]=iu;c[w]=iw;const o=at();for(let q=0;q<n1;q++)g[q]=f[o+q*step];
    let k=-1;for(let q=0;q<n1;q++){if(g[q]>=BIG)continue;if(k<0){k=0;v[0]=q;z[0]=-Infinity;z[1]=Infinity;continue;}
     let s=((g[q]+q*q)-(g[v[k]]+v[k]*v[k]))/(2*q-2*v[k]);while(s<=z[k]){k--;s=((g[q]+q*q)-(g[v[k]]+v[k]*v[k]))/(2*q-2*v[k]);}k++;v[k]=q;z[k]=s;z[k+1]=Infinity;}
    if(k<0)continue;let j=0;for(let q=0;q<n1;q++){while(z[j+1]<q)j++;d[q]=(q-v[j])*(q-v[j])+g[v[j]];}for(let q=0;q<n1;q++)f[o+q*step]=d[q];}}
  return f;};
 const toIn=edt(1),toOut=edt(0),sd=new Float32Array(cells);for(let i=0;i<cells;i++)sd[i]=inside[i]?-(Math.sqrt(toOut[i])-.5)*h:(Math.sqrt(toIn[i])-.5)*h;
 return {min,h,N,sd};}
// The signed distance at a point of the tail's space: trilinear between cell centres; off the grid, the grid's edge plus
// the way to it.
function volumeAt(V,x,y,z){const h=V.h,N=V.N,sd=V.sd,nx=N[0],ny=N[1],nz=N[2];
 let fx=(x-V.min[0])/h,fy=(y-V.min[1])/h,fz=(z-V.min[2])/h;const qx=fx<0?0:fx>nx-1?nx-1:fx,qy=fy<0?0:fy>ny-1?ny-1:fy,qz=fz<0?0:fz>nz-1?nz-1:fz,out=(fx-qx)*(fx-qx)+(fy-qy)*(fy-qy)+(fz-qz)*(fz-qz);
 const ix=Math.min(qx|0,nx-2),iy=Math.min(qy|0,ny-2),iz=Math.min(qz|0,nz-2),tx=qx-ix,ty=qy-iy,tz=qz-iz,o=(iz*ny+iy)*nx+ix,Y=nx,Z=nx*ny,x0=1-tx;
 const c00=sd[o]*x0+sd[o+1]*tx,c10=sd[o+Y]*x0+sd[o+Y+1]*tx,c01=sd[o+Z]*x0+sd[o+Z+1]*tx,c11=sd[o+Z+Y]*x0+sd[o+Z+Y+1]*tx;
 return (c00*(1-ty)+c10*ty)*(1-tz)+(c01*(1-ty)+c11*ty)*tz+(out>0?Math.sqrt(out)*h:0);}
// Where a body point can lie in a tail's volume less than s deep in it at some grid bend, for the planner's table
// (fleshTable): rings about the tail's pivot (axis z, its own; the bend's pitch turns a point about it, keeping its
// height w and its radius r from the pivot), each RING_PHI cells round, the cell's floor on the volume taken as the
// least grid value whose cell the volume reads anywhere in the cell's box (RING_PAD wider every way, past any rounding
// in where a point is taken to lie): volumeAt is a mean of its cell's eight corners (in [0, 1] each), plus the way to
// the grid off it, so it is no less there. A ring's runs: its cells less than s deep, as angles from -pi (a run across
// pi goes on past it); none, or every one (RING_ALL); a ring with any keeps its cells' floors (lo, a little under, as
// float32). Over the box FAR round the tail's at rest, where back() reads.
const RING_PHI=360,RING_DPHI=2*Math.PI/RING_PHI,RING_PAD=1e-5,RING_NONE=new Float64Array(0),RING_ALL=Float64Array.of(-Math.PI,Math.PI);
// How far a frame (three.js elements) can carry two points 1 apart, at most: its 3x3's largest singular value, bounded
// by Gershgorin's discs on its columns' products (exact for a turn and one scale), a little over for rounding.
const opNorm=E=>{const c=[[E[0],E[1],E[2]],[E[4],E[5],E[6]],[E[8],E[9],E[10]]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];let m=0;
 for(let i=0;i<3;i++){let r=dot(c[i],c[i]);for(let j=0;j<3;j++)if(j!==i)r+=Math.abs(dot(c[i],c[j]));if(r>m)m=r;}return Math.sqrt(m)*(1+1e-9);};
function tailRings(t,s){const bx=t.box,p=t.pivot,d=t.vol.h,w0=bx[2]-FAR-p.z,nw=Math.max(1,Math.ceil((bx[5]-bx[2]+2*FAR)/d));
 const rmax=Math.max(...[[bx[0]-FAR,bx[1]-FAR],[bx[0]-FAR,bx[4]+FAR],[bx[3]+FAR,bx[1]-FAR],[bx[3]+FAR,bx[4]+FAR]].map(([x,y])=>Math.hypot(x-p.x,y-p.y))),nr=Math.max(1,Math.ceil(rmax/d));
 return {s,w0,d,nw,rmax,nr,runs:new Array(nw*nr),lo:new Array(nw*nr)};}
function ringRuns(t,R,iw,ir){const V=t.vol,h=V.h,N=V.N,sd=V.sd,mn=V.min,p=t.pivot,P=RING_PAD,nx=N[0],ny=N[1],s=R.s+1e-7,r0=ir*R.d,r1=r0+R.d,z0=p.z+R.w0+iw*R.d;
 const cell=(v,a)=>Math.min(Math.max(Math.floor((v-mn[a])/h),0),N[a]-2),k0=cell(z0-P,2),k1=cell(z0+R.d+P,2)+1,hot=new Uint8Array(RING_PHI),floor=new Float32Array(RING_PHI);let n=0;
 for(let f=0;f<RING_PHI;f++){const a0=-Math.PI+f*RING_DPHI,a1=a0+RING_DPHI,c0=Math.cos(a0),s0=Math.sin(a0),c1=Math.cos(a1),s1=Math.sin(a1);
  const i0=cell(p.x+Math.min(r0*c0,r0*c1,r1*c0,r1*c1)-P,0),i1=cell(p.x+Math.max(r0*c0,r0*c1,r1*c0,r1*c1)+P,0)+1,j0=cell(p.y+Math.min(r0*s0,r0*s1,r1*s0,r1*s1)-P,1),j1=cell(p.y+Math.max(r0*s0,r0*s1,r1*s0,r1*s1)+P,1)+1;
  let lo=Infinity;for(let k=k0;k<=k1;k++)for(let j=j0;j<=j1;j++){let o=(k*ny+j)*nx+i0;for(let i=i0;i<=i1;i++,o++)if(sd[o]<lo)lo=sd[o];}
  floor[f]=lo-Math.abs(lo)*1e-6-1e-9;if(lo<s){hot[f]=1;n++;}}
 if(!n)return RING_NONE;R.lo[iw*R.nr+ir]=floor;if(n===RING_PHI)return RING_ALL;
 const out=[],f0=hot.indexOf(0);for(let q=1;q<=RING_PHI;q++){const f=(f0+q)%RING_PHI;if(!hot[f])continue;let e=q;while(e<RING_PHI&&hot[(f0+e+1)%RING_PHI])e++;const a=-Math.PI+f*RING_DPHI;out.push(a,a+(e-q+1)*RING_DPHI);q=e;}
 return Float64Array.from(out);}
// The body cast into columns along each of a tail's own axes, for telling a point of the tail inside it (fleshDepthAt,
// restCore): in the tail's mesh space, so a point is read along the same axes at rest and as posed; for each axis a
// grid over the other two, h apart, over [lo, hi], each column keeping where each part's surface crosses its centre
// line, and whose. Every part is a closed mesh, and the clothes are layered (a shirt tucked into trousers). Also the
// body's box, half a column wider every way (axesDepth), and whether its parts' numbers fit a 31-bit mask (few).
function bodyAxes(X,Y,Z,tris,tp,lo,hi,h){const P=[X,Y,Z],A=[0,1,2].map(a=>{const u=(a+1)%3,w=(a+2)%3,nu=Math.max(1,Math.ceil((hi[u]-lo[u])/h)),nw=Math.max(1,Math.ceil((hi[w]-lo[w])/h));return {a,u,w,nu,nw,cols:new Array(nu*nw),sorted:null};});
 for(const G of A){const {u,w,nu,nw,cols}=G,U=P[u],W=P[w],C=P[G.a],ul=lo[u],wl=lo[w],uh=lo[u]+nu*h,wh=lo[w]+nw*h;
  for(let f=0,t=0;f<tris.length;f+=3,t++){const i0=tris[f],i1=tris[f+1],i2=tris[f+2],u0=U[i0],u1=U[i1],u2=U[i2],w0=W[i0],w1=W[i1],w2=W[i2],lu=Math.min(u0,u1,u2),hu=Math.max(u0,u1,u2),lw=Math.min(w0,w1,w2),hw=Math.max(w0,w1,w2);
   if(hu<ul||lu>uh||hw<wl||lw>wh)continue;const det=(u1-u0)*(w2-w0)-(u2-u0)*(w1-w0);if(Math.abs(det)<1e-14)continue;
   for(let i=Math.max(0,Math.ceil((lu-ul)/h-.5));i<=Math.min(nu-1,Math.floor((hu-ul)/h-.5));i++){const uu=ul+(i+.5)*h;
    for(let k=Math.max(0,Math.ceil((lw-wl)/h-.5));k<=Math.min(nw-1,Math.floor((hw-wl)/h-.5));k++){const ww=wl+(k+.5)*h,l1=((uu-u0)*(w2-w0)-(u2-u0)*(ww-w0))/det,l2=((u1-u0)*(ww-w0)-(uu-u0)*(w1-w0))/det;if(l1<0||l2<0||l1+l2>1)continue;
     (cols[k*nu+i]??=[]).push(C[i0]+l1*(C[i1]-C[i0])+l2*(C[i2]-C[i0]),tp[t]);}}}}
 let top=0;for(let t=0;t<tp.length;t++)if(tp[t]>top)top=tp[t];
 const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];for(let f=0;f<tris.length;f++){const i=tris[f];for(let a=0;a<3;a++){const v=P[a][i];if(v<box[a])box[a]=v;if(v>box[3+a])box[3+a]=v;}}
 const e=h/2+1e-7;for(let a=0;a<3;a++){box[a]-=e;box[3+a]+=e;}
 return {lo,h,A,few:top<31,box};}
// How deep a point lies inside the body (bodyAxes): a part holds it where two of its three lines through the point
// (its column on each axis) say so, by an odd number of the part's crossings past it on that line (a column's centre
// stands in for the point across its width); how deep, by the nearest crossing of that part on any of the three, as
// the distance from the point to it (each a point of the part's surface: the depth is no more); the deepest part held
// in. -1 where none holds it. A column's crossings are sorted, part by part, on its first question (axesDepthAll).
// The same depth, to the bit, read from each column's crossings as cast, unsorted (the planner asks it of 48 points of
// the tail at each of its 775 bends at every sample, most of them outside the body): which parts hold the point first,
// each line's parts with an odd number of crossings past it as bits, and the distances only for the parts two lines
// hold, each line's nearest crossing of the part taken over all of them (the least past the point and the least at or
// before it, as the sorted search finds them). Past the body's box by more than half a column every way (box) no
// part holds it: on that coordinate no crossing lies past it on its own line and no other line meets the body, or
// every crossing lies past it on its own line and again no other line meets the body, one line at the most. Bodies
// of more than 31 parts (the mammals have 7 to 16) are read part by part.
const AX_L=[null,null,null],AX_C=new Float64Array(3),AX_F=new Float64Array(3),AX_M=new Int32Array(3);
function axesDepth(B,x,y,z){const v=axesDepthOdd(B,x,y,z);if(TAIL_TABLE.check){TAIL_TABLE.depths++;if(!Object.is(v,axesDepthAll(B,x,y,z)))TAIL_TABLE.depthsParted++;}return v;}
function axesDepthOdd(B,x,y,z){if(!B.few)return axesDepthAll(B,x,y,z);const h=B.h,lo=B.lo,A=B.A,bb=B.box;if(x<bb[0]||y<bb[1]||z<bb[2]||x>bb[3]||y>bb[4]||z>bb[5])return -1;
 for(let g=0;g<3;g++){const G=A[g],{a:ga,u,w,nu,nw,cols}=G,qu=u===0?x:u===1?y:z,qw=w===0?x:w===1?y:z,i=Math.floor((qu-lo[u])/h),k=Math.floor((qw-lo[w])/h);AX_L[g]=null;AX_M[g]=0;
  if(i<0||k<0||i>=nu||k>=nw)continue;const L=cols[k*nu+i];if(!L)continue;const c=ga===0?x:ga===1?y:z,du=qu-(lo[u]+(i+.5)*h),dw=qw-(lo[w]+(k+.5)*h);let m=0;
  for(let e=0;e<L.length;e+=2)if(L[e]>c)m^=1<<L[e+1];AX_L[g]=L;AX_C[g]=c;AX_F[g]=du*du+dw*dw;AX_M[g]=m;}
 const m0=AX_M[0],m1=AX_M[1],m2=AX_M[2],hold=(m0&m1)|(m0&m2)|(m1&m2);if(!hold)return -1;let best=-1;
 for(let p=0;p<31;p++){if(!((hold>>>p)&1))continue;let D=Infinity;
  for(let g=0;g<3;g++){const L=AX_L[g];if(!L)continue;const c=AX_C[g];let up=Infinity,dn=Infinity,has=false;
   for(let e=0;e<L.length;e+=2){if(L[e+1]!==p)continue;has=true;const Y=L[e];if(Y>c){if(Y-c<up)up=Y-c;}else if(c-Y<dn)dn=c-Y;}
   if(!has)continue;const nd=Math.min(up,dn),dd=Math.sqrt(AX_F[g]+nd*nd);if(dd<D)D=dd;}
  if(D>best)best=D;}
 return best;}
const AX_V=new Uint8Array(256),AX_D=new Float64Array(256).fill(NaN),AX_T=[];
function axesDepthAll(B,x,y,z){const q=[x,y,z],h=B.h,lo=B.lo;AX_T.length=0;
 for(const G of B.A){const {u,w,nu,nw,cols}=G,i=Math.floor((q[u]-lo[u])/h),k=Math.floor((q[w]-lo[w])/h);if(i<0||k<0||i>=nu||k>=nw)continue;const o=k*nu+i,L=cols[o];if(!L)continue;
  const S=(G.sorted??=new Array(nu*nw))[o]??=byPart(L),du=q[u]-(lo[u]+(i+.5)*h),dw=q[w]-(lo[w]+(k+.5)*h),off=du*du+dw*dw,c=q[G.a];
  for(let e=0;e<S.length;e+=2){const p=S[e],Ys=S[e+1];let a=0,b=Ys.length;while(a<b){const mid=(a+b)>>1;if(Ys[mid]>c)b=mid;else a=mid+1;}
   const nd=Math.min(a<Ys.length?Ys[a]-c:Infinity,a>0?c-Ys[a-1]:Infinity),dd=Math.sqrt(off+nd*nd);if(!AX_V[p]&&!(AX_D[p]<Infinity)){AX_T.push(p);AX_D[p]=Infinity;}
   if((Ys.length-a)&1)AX_V[p]++;if(dd<AX_D[p])AX_D[p]=dd;}}
 let best=-1;for(const p of AX_T){if(AX_V[p]>=2&&AX_D[p]>best)best=AX_D[p];AX_V[p]=0;AX_D[p]=NaN;}return best;}
function byPart(L){const by=new Map();for(let a=0;a<L.length;a+=2){let Y=by.get(L[a+1]);if(!Y)by.set(L[a+1],Y=[]);Y.push(L[a]);}const out=[];for(const [p,Y] of by){Y.sort((m,n)=>m-n);out.push(p,Float64Array.from(Y));}return out;}
// The planner's bends (pitch -150 to 150, yaw -120 to 120 degrees, every 10), and a bend's place on it (-1 off it).
const TAIL_GRID=[];for(let a=-150;a<=150;a+=10)for(let b=-120;b<=120;b+=10)TAIL_GRID.push([a,b]);
const gridAt=(a,b)=>a%10||b%10||Math.abs(a)>150||Math.abs(b)>120?-1:(a+150)/10*25+(b+120)/10,REST=gridAt(0,0);
// The grid's turns at 256 levels of a point's blend: for each level the cosine and sine of each pitch (31) and yaw (25).
let TURNS=null;const turnTables=()=>{const out=new Float32Array(256*112);for(let l=0;l<256;l++){const b=l/255,o=l*112;for(let i=0;i<31;i++){const a=(i*10-150)*DEG*b;out[o+2*i]=Math.cos(a);out[o+2*i+1]=Math.sin(a);}for(let i=0;i<25;i++){const a=(i*10-120)*DEG*b;out[o+62+2*i]=Math.cos(a);out[o+63+2*i]=Math.sin(a);}}return out;};
export function createTailBend(worker){
 const hips=worker.bones.find(b=>b.name==='hips');
 const tails=worker.parts.filter(p=>/tail/.test(p.name)).map(part=>{
  const pos=part.geometry.attributes.position,nrm=part.geometry.attributes.normal,base=Float32Array.from(pos.array),baseN=nrm&&Float32Array.from(nrm.array),sk=part.skeleton,hi=sk.bones.indexOf(hips),n=pos.count;
  // The root: the tail's points nearest the hips joint, in the mesh's bind space.
  const joint=V().applyMatrix4(sk.boneInverses[hi].clone().invert()).applyMatrix4(part.bindMatrixInverse),P=i=>V(base[3*i],base[3*i+1],base[3*i+2]);
  const dist=Array.from({length:n},(_,i)=>P(i).distanceTo(joint)),near=Math.min(...dist),pivot=V();let m=0;
  for(let i=0;i<n;i++)if(dist[i]<near+.025){pivot.add(P(i));m++;}pivot.divideScalar(m);
  const len=Math.max(...Array.from({length:n},(_,i)=>P(i).distanceTo(pivot))),r1=Math.max(.05,.45*len);
  const reach=Float32Array.from({length:n},(_,i)=>T.MathUtils.smoothstep(P(i).distanceTo(pivot),.015,r1)),blend=reach.map(r=>T.MathUtils.smoothstep(r,ROOT,1));
  // sample: the fitted points (all but the root's); soft: which of them are the base's
  const sample=Array.from({length:n},(_,i)=>i).filter(i=>reach[i]>=ROOT);
  // core: 48 of the fitted points spread over the tail (each the farthest from those before, from the farthest from the
  // pivot), whose depth in the body fleshDepthAt reads at each bend (places in sample): the eighths' centres by reach
  // mixed a long tail's rope and tuft (the donkey's, radii to 35 cm, every centre about the middle: 9 cm in its trousers
  // unread)
  const core=(()=>{const N=sample.length,K=Math.min(48,N),out=new Uint32Array(K),dmin=new Float64Array(N).fill(Infinity),at=(k,a)=>base[3*sample[k]+a];let cur=0,far=-1;
   for(let k=0;k<N;k++){const d=Math.hypot(at(k,0)-pivot.x,at(k,1)-pivot.y,at(k,2)-pivot.z);if(d>far){far=d;cur=k;}}
   for(let q=0;q<K;q++){out[q]=cur;const cx=at(cur,0),cy=at(cur,1),cz=at(cur,2);let best=-1,arg=0;for(let k=0;k<N;k++){const d=Math.hypot(at(k,0)-cx,at(k,1)-cy,at(k,2)-cz);if(d<dmin[k])dmin[k]=d;if(dmin[k]>best){best=dmin[k];arg=k;}}cur=arg;}
   return out;})();
  return {part,pos,nrm,base,baseN,pivot,blend,reach,hi,n,len,r1,vol:tailVolume(base,part.geometry.index?.array),box:(()=>{const b=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];for(let i=0;i<n;i++)for(let a=0;a<3;a++){b[a]=Math.min(b[a],base[3*i+a]);b[3+a]=Math.max(b[3+a],base[3*i+a]);}return b;})(),sample,core,soft:Uint8Array.from(sample,i=>blend[i]<.5?1:0),...bandsOf(base,pivot,sample,n,len)};});
 const byName=new Map(tails.map(t=>[t.part.name,t])),attached=new WeakMap();
 const q=Q(),qz=Q(),Y=V(0,1,0),Z=V(0,0,1),M=new T.Matrix4(),B=new T.Matrix4(),Ri=new T.Matrix4(),Mi=new T.Matrix4(),v=V(),w=V(),nf=V();
 const turn=(pitch,yaw,b)=>q.setFromAxisAngle(Y,yaw*b).multiply(qz.setFromAxisAngle(Z,pitch*b));
 const bent=(t,i,pitch,yaw,out)=>out.set(t.base[3*i]-t.pivot.x,t.base[3*i+1]-t.pivot.y,t.base[3*i+2]-t.pivot.z).applyQuaternion(turn(pitch,yaw,t.blend[i])).add(t.pivot);
 const bendAll=cands=>tails.map(t=>cands.map(([a,b])=>{const out=new Float32Array(3*t.sample.length+4);let cx=0,cy=0,cz=0;const N=t.sample.length;t.sample.forEach((i,k)=>{bent(t,i,a*DEG,b*DEG,v);out[3*k]=v.x;out[3*k+1]=v.y;out[3*k+2]=v.z;cx+=v.x/N;cy+=v.y/N;cz+=v.z/N;});
  let r=0;for(let k=0;k<N;k++)r=Math.max(r,Math.hypot(out[3*k]-cx,out[3*k+1]-cy,out[3*k+2]-cz));out.set([cx,cy,cz,r],3*N);return out;}));
 let gridBends=null,gridSlices=null,restIn=null,gridCentres=null;
 return {count:tails.length,
  isRoot:(name,i)=>{const t=byName.get(name);return !!t&&t.reach[i]<ROOT;},
  // Where each of a probe's points lies against each tail at rest (its signed distance in the tail's volume, the body
  // in its bind pose, both in their bind space, the skeleton's), for a point of a part not a tail's that lies within
  // ATTACH of the tail or inside it there, NaN for the rest: the clothes the tail comes out through, which no bend takes
  // it off. fleshPrep counts such a point only once it lies more than ATTACH deeper in the tail than at rest. Counted
  // as any other, the trousers by a small tail at rest kept the plan off the rest bend, and it bent the rabbit's,
  // sheep's and pigs' tails into them; left out, the sheep's trousers pressed 2.1 cm past rest into its tail, unread.
  // The distance is the tail's own (its bind space): ATTACH over the scale its bind matrix carries.
  attachedOf(probe){let a=attached.get(probe);if(a)return a;a=tails.map(()=>new Float32Array(probe.count).fill(NaN));const parts=new Map(worker.parts.map(q=>[q.name,q])),R=new T.Matrix4();
   tails.forEach((t,j)=>{let last=null;const S=Math.cbrt(Math.abs(t.part.bindMatrix.determinant()))||1;for(let i=0;i<probe.count;i++){const q=parts.get(probe.names[probe.part[i]]);if(!q||/tail/.test(q.name))continue;if(q!==last){R.copy(t.part.bindMatrix).invert().multiply(q.bindMatrix);last=q;}
    v.fromBufferAttribute(q.geometry.attributes.position,probe.vertex[i]).applyMatrix4(R);const sd=volumeAt(t.vol,v.x,v.y,v.z);if(sd<ATTACH/S)a[j][i]=sd;}});
   attached.set(probe,a);return a;},
  set(pitch,yaw){for(const t of tails){for(let i=0;i<t.n;i++){bent(t,i,pitch,yaw,v);t.pos.setXYZ(i,v.x,v.y,v.z);if(t.nrm){w.set(t.baseN[3*i],t.baseN[3*i+1],t.baseN[3*i+2]).applyQuaternion(turn(pitch,yaw,t.blend[i]));t.nrm.setXYZ(i,w.x,w.y,w.z);}}
   t.pos.needsUpdate=true;if(t.nrm)t.nrm.needsUpdate=true;}},
  // Where each tail is carried under the current bones (to keep for later), and the world points of the tail bent by
  // (pitch, yaw) under a kept frame or the current bones, for fitting, each with whether it is the base's.
  frame:()=>tails.map(t=>{const s=t.part.skeleton;return new T.Matrix4().multiplyMatrices(t.part.matrixWorld,t.part.bindMatrixInverse).multiply(B.multiplyMatrices(s.bones[t.hi].matrixWorld,s.boneInverses[t.hi])).multiply(t.part.bindMatrix);}),
  world(pitch,yaw,visit,frame=null){tails.forEach((t,j)=>{if(frame)M.copy(frame[j]);else{const s=t.part.skeleton;M.multiplyMatrices(t.part.matrixWorld,t.part.bindMatrixInverse).multiply(B.multiplyMatrices(s.bones[t.hi].matrixWorld,s.boneInverses[t.hi])).multiply(t.part.bindMatrix);}
   t.sample.forEach((i,k)=>visit(bent(t,i,pitch,yaw,v).applyMatrix4(M),t.soft[k]));});},
  // Each candidate bend's points (pitch, yaw in degrees), bent once in the space a kept frame carries, then their centre
  // and radius; and each tail's root and reach there, and which of its fitted points are the base's, for the planned
  // follow.
  bends:cands=>cands===TAIL_GRID?(gridBends??=bendAll(cands)):bendAll(cands),
  // Each grid bend's eight slices (its fitted points in eighths by reach), each a sphere about the tail's pivot (x, y,
  // z, radius; -1 for an empty slice), for fleshDepth: tighter about a plume than one sphere about it all.
  slices:()=>gridSlices??=tails.map((t,j)=>{const B=(gridBends??=bendAll(TAIL_GRID))[j],N=t.sample.length,q=new Uint8Array(N);Array.from({length:N},(_,k)=>k).sort((x,y)=>t.reach[t.sample[x]]-t.reach[t.sample[y]]).forEach((k,r)=>{q[k]=Math.min(7,Math.floor(8*r/N));});t.eighth=q;
   const out=new Float32Array(32*B.length),c3=new Float64Array(32),cnt=new Uint16Array(8);B.forEach((pts,c)=>{c3.fill(0);cnt.fill(0);for(let k=0;k<N;k++){const s=q[k];c3[4*s]+=pts[3*k];c3[4*s+1]+=pts[3*k+1];c3[4*s+2]+=pts[3*k+2];cnt[s]++;}
    for(let s=0;s<8;s++)if(cnt[s]){c3[4*s]/=cnt[s];c3[4*s+1]/=cnt[s];c3[4*s+2]/=cnt[s];}for(let k=0;k<N;k++){const s=q[k],d=Math.hypot(pts[3*k]-c3[4*s],pts[3*k+1]-c3[4*s+1],pts[3*k+2]-c3[4*s+2]);if(d>c3[4*s+3])c3[4*s+3]=d;}
    for(let s=0;s<8;s++)out.set(cnt[s]?[c3[4*s]-t.pivot.x,c3[4*s+1]-t.pivot.y,c3[4*s+2]-t.pivot.z,c3[4*s+3]]:[0,0,0,-1],32*c+4*s);});return out;}),
  // Each tail's fitted points in the eighths slices() takes them in (their places in sample, in order), for the
  // planner's table of the floor and the obstacle.
  eighths(){this.slices();return tails.map(t=>t.eighths??=Array.from({length:8},(_,s)=>Uint32Array.from(t.sample.keys()).filter(k=>t.eighth[k]===s)));},
  reach:()=>tails.map(t=>({pivot:t.pivot.clone(),len:t.len,soft:t.soft})),
  // How deep each of each tail's core points, unbent, lies inside the body at rest, its bind pose (0 outside), read as
  // fleshDepthAt reads it as posed (bodyAxes in the tail's mesh space): what the tail grows out of (the rabbit's and the
  // sheep's tails sit in their trousers), which fleshDepthAt counts only past that.
  restCore(){return restIn??=tails.map((t,j)=>{const parts=worker.parts.filter(q=>!/tail/.test(q.name));let n=0;for(const q of parts)n+=q.geometry.attributes.position.count;
   const X=new Float32Array(n),Y=new Float32Array(n),Z=new Float32Array(n),tris=[],tp=[];let k=0;
   parts.forEach((q,pi)=>{const pos=q.geometry.attributes.position,e=q.bindMatrix.elements,k0=k,ix=q.geometry.index;for(let i=0;i<pos.count;i++,k++){const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);X[k]=e[0]*x+e[4]*y+e[8]*z+e[12];Y[k]=e[1]*x+e[5]*y+e[9]*z+e[13];Z[k]=e[2]*x+e[6]*y+e[10]*z+e[14];}
    const nn=ix?ix.count:pos.count;for(let f=0;f<nn;f+=3){tris.push(k0+(ix?ix.getX(f):f),k0+(ix?ix.getX(f+1):f+1),k0+(ix?ix.getX(f+2):f+2));tp.push(pi);}});
   const e=new T.Matrix4().copy(t.part.bindMatrix).invert().elements;for(let i=0;i<n;i++){const x=X[i],y=Y[i],z=Z[i];X[i]=e[0]*x+e[4]*y+e[8]*z+e[12];Y[i]=e[1]*x+e[5]*y+e[9]*z+e[13];Z[i]=e[2]*x+e[6]*y+e[10]*z+e[14];}
   const R=t.len+.05,p=t.pivot,occ=bodyAxes(X,Y,Z,tris,tp,[p.x-R,p.y-R,p.z-R],[p.x+R,p.y+R,p.z+R],Math.max(.01,R/32)),out=new Float32Array(t.core.length);
   t.core.forEach((k,q)=>{const i=t.sample[k];out[q]=Math.max(0,axesDepth(occ,t.base[3*i],t.base[3*i+1],t.base[3*i+2]));});
   return out;});},
  // The body against the tails (the solver's fleshPts: every other surface point of the body, not a tail's, in groups
  // by the bone that carries it, each group with a sphere about its points, all in the world; and the whole surface,
  // for the columns). Each point is taken into each tail's space under a kept frame, once; a point farther from the
  // pivot than the tail's length cannot reach into the tail at any bend, which turns each point about the pivot, nor
  // can one the bend does not turn, by the root, which is the trunk's; one the tail grows out of (attachedOf) counts
  // only past where it lies at rest. The deepest any point goes into a tail at a bend is FLESH_GAP less the tail's
  // signed distance where the point lies at rest: turned back about the pivot by the bend at its own distance (about Y
  // by -yaw, then about Z by -pitch, each times its blend). A group is read only where its sphere comes within 7 cm of
  // a slice of the bend, and then every point of it, its fourth points (coarse) and the rest (pts) alike (read at the
  // fourth points first and the rest only where those came within FAR of the tail, a group whose fourth points all lay
  // farther hid the rest: on the bull's window a point 1.17 cm in read 1.60 cm clear). The tail inside the body is read
  // by the body cast into the tail's own space each sample (bodyAxes, about its pivot out to its length and 5 cm, made
  // here). fleshDepth keeps each sample's answer for a grid bend (c, its place on TAIL_GRID): the follower, the
  // post-join check, whether to plan and the planner ask the same bends again and again; it answers in metres of the
  // world, -Infinity where nothing of the body is near.
  fleshPrep(G,frame){if(!G)return null;return tails.map((t,j)=>{Mi.copy(frame[j]).invert();const sc=Math.cbrt(Math.abs(Mi.determinant()))||1,cen=new Float32Array(4*G.length),pts=[],coarse=[];
   G.forEach((g,q)=>{v.fromArray(g.c).applyMatrix4(Mi).sub(t.pivot);cen.set([v.x,v.y,v.z,g.r*sc],4*q);let n=0;
    for(let k=0;k<g.p.length;k+=3){const ra=g.m?g.m[k/3*tails.length+j]:NaN;v.fromArray(g.p,k).applyMatrix4(Mi).sub(t.pivot);const d=v.length();if(d-g.gap*sc>t.len)continue;const b=T.MathUtils.smoothstep(T.MathUtils.smoothstep(d,.015,t.r1),ROOT,1);if(!(b>0))continue;
     (n++%4===0?coarse:pts).push(v.x,v.y,v.z,ra===ra?ra-ATTACH*sc:g.gap*sc,b,q);}});
   let occ=null;if(G.body){const {X,Y,Z}=G.body,n=X.length,TX=new Float32Array(n),TY=new Float32Array(n),TZ=new Float32Array(n),e=Mi.elements;
    for(let i=0;i<n;i++){const x=X[i],y=Y[i],z=Z[i];TX[i]=e[0]*x+e[4]*y+e[8]*z+e[12];TY[i]=e[1]*x+e[5]*y+e[9]*z+e[13];TZ[i]=e[2]*x+e[6]*y+e[10]*z+e[14];}
    const R=t.len+.05,p=t.pivot;occ=bodyAxes(TX,TY,TZ,G.body.tris,G.body.part,[p.x-R,p.y-R,p.z-R],[p.x+R,p.y+R,p.z+R],Math.max(.01,R/32));}
   return {cen,groups:G.length,coarse:Float32Array.from(coarse),pts:Float32Array.from(pts),occ,sc,gap:(G[0]?.gap??0)*sc};});},
  fleshDepth(prep,pitch,yaw,c=-1){if(!prep)return -Infinity;if(c>=0){const memo=prep.memo??=new Float32Array(TAIL_GRID.length).fill(NaN);if(memo[c]===memo[c])return memo[c];return memo[c]=this.fleshDepthAt(prep,pitch,yaw,c);}return this.fleshDepthAt(prep,pitch,yaw,-1);},
  // The same, unkept: a grid bend's turns read from the tables at the point's blend (0.3 degrees off at the most); off
  // the grid, the nearest grid bend's slices bound it, each wider by the swing between the two at the tail's length.
  fleshDepthAt(prep,pitch,yaw,c){let M=-Infinity;const SL=this.slices(),TB=TURNS??=turnTables(),grid=c>=0,a0=grid?c:gridAt(10*Math.round(clamp(pitch/DEG,-150,150)/10),10*Math.round(clamp(yaw/DEG,-120,120)/10));
   const ia=Math.floor(a0/25),ib=a0%25,da=Math.abs(pitch/DEG-(ia*10-150)),db=Math.abs(yaw/DEG-(ib*10-120));
   tails.forEach((t,j)=>{let m=-Infinity;const p=t.pivot,bx=t.box,{cen,groups,coarse,pts,sc}=prep[j],sl=SL[j],wide=.07*sc+(grid?0:t.len*(da+db)*DEG),near=new Uint8Array(groups);
    for(let q=0;q<groups;q++){const gx=cen[4*q],gy=cen[4*q+1],gz=cen[4*q+2],gr=cen[4*q+3];for(let s=0;s<8;s++){const o=32*a0+4*s,R=sl[o+3];if(R<0)continue;const ex=sl[o]-gx,ey=sl[o+1]-gy,ez=sl[o+2]-gz,rr=R+gr+wide;if(ex*ex+ey*ey+ez*ez<rr*rr){near[q]=1;break;}}}
    // a point farther than FAR outside the tail's box at rest is past telling: not looked up
    const back=(A,k)=>{const b=A[k+4];let cy,sy,cz,sz;if(grid){const o=Math.round(b*255)*112;cz=TB[o+2*ia];sz=TB[o+2*ia+1];cy=TB[o+62+2*ib];sy=TB[o+63+2*ib];}else{cy=Math.cos(yaw*b);sy=Math.sin(yaw*b);cz=Math.cos(pitch*b);sz=Math.sin(pitch*b);}
     const x1=cy*A[k]-sy*A[k+2],z1=sy*A[k]+cy*A[k+2],y1=A[k+1],X=p.x+cz*x1+sz*y1,Y=p.y-sz*x1+cz*y1,Z=p.z+z1;
     if(X<bx[0]-FAR||X>bx[3]+FAR||Y<bx[1]-FAR||Y>bx[4]+FAR||Z<bx[2]-FAR||Z>bx[5]+FAR)return -Infinity;return A[k+3]-volumeAt(t.vol,X,Y,Z);};
    for(let k=0;k<coarse.length;k+=6){const q=coarse[k+5];if(!near[q])continue;const e=back(coarse,k);if(e>m)m=e;}
    for(let k=0;k<pts.length;k+=6){const q=pts[k+5];if(!near[q])continue;const e=back(pts,k);if(e>m)m=e;}
    // The tail inside the body though no point of the body is inside it (a small tail slips between them into the
    // clothes): each of the tail's core points as the bend has it (the grid's bent points; bent anew off the grid) inside
    // the body as bodyAxes reads it, in by its depth past its depth at rest (restCore, read the same way) less a
    // column's width, which the reading is good to (at the battle stance the sheep's rest bend read 1.0 cm past rest,
    // the truth 0, and its plan held the tail 3.16 cm off rest at both ends of every crossing).
    const {occ,gap}=prep[j];if(occ){const RC=this.restCore()[j],G0=grid?(gridBends??=bendAll(TAIL_GRID))[j][c]:null;
     for(let q=0;q<t.core.length;q++){const k=t.core[q];let x,y,z;if(G0){x=G0[3*k];y=G0[3*k+1];z=G0[3*k+2];}else{bent(t,t.sample[k],pitch,yaw,v);x=v.x;y=v.y;z=v.z;}
      const d=axesDepth(occ,x,y,z)-RC[q]-occ.h;if(d>0&&d>m)m=d;}}
    if(m/sc>M)M=m/sc;});return M;},
  // The planner's row of the body at a sample (planTail's DA): fleshDepth at every grid bend, plus mg, into da, read
  // only where an entry can matter. Every entry at or below -NEAR plans alike, and mg is at most GAP, so a body point
  // that lies at a bend more than cut (the planner's NEAR + GAP) further out of the tail than its own allowance (its
  // gap, or what it lies in at rest) cannot lift that entry to where it counts. Each point is turned back by each yaw
  // as back() turns it; the pitch then turns it about the tail's own z through the pivot, keeping its height and its
  // radius there, so its ring (tailRings) shows the pitches that can take it into a cell less than s deep, and only
  // those are read, as back() reads them; nor one whose cell's floor shows it cannot rise past its bend's deepest read
  // so far. The core points are read as fleshDepthAt reads them, a bend's 48 passed over at once where their box lies
  // past the body's (axesDepth reads -1 there). So wherever the row can matter it is fleshDepth's, to the bit, and
  // elsewhere it is no more than -NEAR, as fleshDepth's is (TAIL_TABLE.check reads both). A bend fleshDepth has kept
  // already is read from its memo, and one this reads in full is kept there (returned as kept). Read at every bend in
  // full, the skunk's climb read 1,559 points a bend at each sample, 160 of which could matter.
  fleshTable(prep,mg,da,cut){const SL=this.slices(),TB=TURNS??=turnTables(),nc=TAIL_GRID.length,memo=prep.memo??=new Float32Array(nc).fill(NaN),M=new Float64Array(nc).fill(-Infinity);
   tails.forEach((t,j)=>{const p=t.pivot,bx=t.box,{cen,groups,coarse,pts,sc,occ}=prep[j],sl=SL[j],wide=.07*sc,mj=new Float64Array(nc).fill(-Infinity),near=new Uint8Array(groups*nc),seen=new Uint8Array(groups);
    for(let c=0;c<nc;c++){if(memo[c]===memo[c])continue;for(let q=0;q<groups;q++){const gx=cen[4*q],gy=cen[4*q+1],gz=cen[4*q+2],gr=cen[4*q+3];for(let s=0;s<8;s++){const o=32*c+4*s,R=sl[o+3];if(R<0)continue;const ex=sl[o]-gx,ey=sl[o+1]-gy,ez=sl[o+2]-gz,rr=R+gr+wide;if(ex*ex+ey*ey+ez*ez<rr*rr){near[q*nc+c]=1;seen[q]=1;break;}}}}
    let need=-Infinity;for(const A of [coarse,pts])for(let k=0;k<A.length;k+=6)if(seen[A[k+5]]&&A[k+3]>need)need=A[k+3];need+=(cut+1e-6)*sc;
    let R=t.rings;if(need>-Infinity&&!(R&&R.s>=need))R=t.rings=tailRings(t,need*(1+1e-6)+1e-9);
    const lim=R?R.rmax*(1+1e-6)+1e-6:0,zlo=bx[2]-FAR,zhi=bx[5]+FAR;
    for(const A of [coarse,pts])for(let k=0;k<A.length;k+=6){const q=A[k+5];if(!seen[q])continue;const nq=q*nc,l=Math.round(A[k+4]*255),o=l*112,ax=A[k],ay=A[k+1],az=A[k+2],g=A[k+3],step=10*DEG*l/255;
     for(let ib=0;ib<25;ib++){const cy=TB[o+62+2*ib],sy=TB[o+63+2*ib],x1=cy*ax-sy*az,z1=sy*ax+cy*az,y1=ay,Z=p.z+z1;if(Z<zlo||Z>zhi)continue;
      const r=Math.sqrt(x1*x1+y1*y1);if(r>lim)continue;let runs,floor=null;if(l===0)runs=RING_ALL;else{const iw=Math.min(R.nw-1,Math.max(0,Math.floor((z1-R.w0)/R.d))),ir=Math.min(R.nr-1,Math.floor(r/R.d)),at=iw*R.nr+ir;runs=R.runs[at]??=ringRuns(t,R,iw,ir);floor=R.lo[at];}
      if(!runs.length)continue;let pick=0;const f0=floor?Math.atan2(y1,x1):0,fs=step/RING_DPHI,fb=(f0+Math.PI)/RING_DPHI+15*fs;
      if(runs===RING_ALL)pick=0x7fffffff;else{const cyc=2*Math.PI/step;for(let u=0;u<runs.length;u+=2){const A0=(f0-runs[u+1])/step+15,B0=(f0-runs[u])/step+15;for(let w=Math.ceil((-1-B0)/cyc),wn=Math.floor((31-A0)/cyc);w<=wn;w++){const lo=Math.max(0,Math.ceil(A0+cyc*w-1e-6)),hi=Math.min(30,Math.floor(B0+cyc*w+1e-6));for(let a=lo;a<=hi;a++)pick|=1<<a;}}}
      while(pick){const bit=pick&-pick,a=31-Math.clz32(bit);pick^=bit;const c=a*25+ib;if(!near[nq+c])continue;
       if(floor&&mj[c]>-Infinity){let f=Math.floor(fb-a*fs);if(f<0)f+=RING_PHI;else if(f>=RING_PHI)f-=RING_PHI;if(g-floor[f]+1e-9<=mj[c])continue;}
       const cz=TB[o+2*a],sz=TB[o+2*a+1],X=p.x+cz*x1+sz*y1,Y=p.y-sz*x1+cz*y1;
       if(X<bx[0]-FAR||X>bx[3]+FAR||Y<bx[1]-FAR||Y>bx[4]+FAR||Z<bx[2]-FAR||Z>bx[5]+FAR)continue;const e=g-volumeAt(t.vol,X,Y,Z);if(e>mj[c])mj[c]=e;}}}
    if(occ){const RC=this.restCore()[j],GB=(gridBends??=bendAll(TAIL_GRID))[j],CB=t.coreBox??=coreBoxes(t,GB),bb=occ.box;for(let c=0;c<nc;c++){if(memo[c]===memo[c]||CB[6*c+3]<bb[0]||CB[6*c+4]<bb[1]||CB[6*c+5]<bb[2]||CB[6*c]>bb[3]||CB[6*c+1]>bb[4]||CB[6*c+2]>bb[5])continue;const G0=GB[c];let m=mj[c];
     for(let q=0;q<t.core.length;q++){const k=t.core[q],x=G0[3*k],y=G0[3*k+1],z=G0[3*k+2];if(!TAIL_TABLE.check&&(x<bb[0]||y<bb[1]||z<bb[2]||x>bb[3]||y>bb[4]||z>bb[5]))continue;const d=axesDepth(occ,x,y,z)-RC[q]-occ.h;if(d>0&&d>m)m=d;}mj[c]=m;}}
    for(let c=0;c<nc;c++)if(mj[c]/sc>M[c])M[c]=mj[c]/sc;});
   const kept=new Uint8Array(nc);for(let c=0;c<nc;c++){if(memo[c]===memo[c]){da[c]=memo[c]+mg;continue;}da[c]=M[c]+mg;if(M[c]>-cut){memo[c]=M[c];kept[c]=1;}}return kept;},
  // The farthest squash would press any fitted point of a tail out of a box (spineWalk, pressDepth; a point under the
  // floor lifted onto it first, as squash lifts it), as the bend (pitch, yaw in degrees; c its place on TAIL_GRID, or
  // -1) puts it under kept frames: a wall's thickness and more for a point through it; negative, how far before a face
  // the nearest point lies; -Infinity where no point lies within any box's other extents. Tail `only` alone if given.
  // For the planner and the report, with depthAt and into, which read a point only inside a box: the skunk's plume
  // through the window's sill wall read clear past it.
  through(boxes,frame,pitch,yaw,c=-1,only=-1,cut=-Infinity){let m=-Infinity;if(!boxes.length)return m;
   for(let j=0;j<tails.length;j++){if(only>=0&&j!==only)continue;const t=tails[j],N=t.sample.length,E=frame[j].elements;let pts=c>=0?(gridBends??=bendAll(TAIL_GRID))[j][c]:null,C0;
    if(pts)C0=((gridCentres??=tails.map(()=>[]))[j][c]??=centresOf(t.sband,t.nb,pts,N));
    else{pts=t.thP??=new Float32Array(3*N);for(let k=0;k<N;k++){bent(t,t.sample[k],pitch*DEG,yaw*DEG,v);pts[3*k]=v.x;pts[3*k+1]=v.y;pts[3*k+2]=v.z;}C0=centresOf(t.sband,t.nb,pts,N,t.thC0??=new Float32Array(3*t.nb));}
    const C=t.thC??=new Float32Array(3*t.nb),st=t.thS??=new Int8Array(t.nb),p=t.pivot;
    for(let s=0;s<t.nb;s++){const x=C0[3*s],y=C0[3*s+1],z=C0[3*s+2];if(x!==x){C[3*s]=NaN;continue;}C[3*s]=E[0]*x+E[4]*y+E[8]*z+E[12];C[3*s+1]=E[1]*x+E[5]*y+E[9]*z+E[13];C[3*s+2]=E[2]*x+E[6]*y+E[10]*z+E[14];}
    const px=E[0]*p.x+E[4]*p.y+E[8]*p.z+E[12],py=E[1]*p.x+E[5]*p.y+E[9]*p.z+E[13],pz=E[2]*p.x+E[6]*p.y+E[10]*p.z+E[14];
    const BR=cut>-Infinity&&c>=0?((t.bandR??=[])[c]??=bandRadii(t,C0,pts)):null,BI=BR&&(t.bandIdx??=Array.from({length:t.nb},(_,s)=>Uint32Array.from(t.sband.keys()).filter(k=>t.sband[k]===s))),op=BR?opNorm(E):0;
    for(const b of boxes){spineWalk(b,px,py,pz,C,t.nb,st);
     if(BR){for(let s=0;s<t.nb;s++){const ks=BI[s];if(!ks.length||!bandReach(b,st[s],C,s,BR[s]*op+1e-6,cut))continue;
      for(const k of ks){const x=pts[3*k],y=pts[3*k+1],z=pts[3*k+2],d=pressDepth(b,st,C,t.sband[k],px,py,E[0]*x+E[4]*y+E[8]*z+E[12],Math.max(0,E[1]*x+E[5]*y+E[9]*z+E[13]),E[2]*x+E[6]*y+E[10]*z+E[14]);if(d>m)m=d;}}continue;}
     for(let k=0;k<N;k++){const x=pts[3*k],y=pts[3*k+1],z=pts[3*k+2],d=pressDepth(b,st,C,t.sband[k],px,py,E[0]*x+E[4]*y+E[8]*z+E[12],Math.max(0,E[1]*x+E[5]*y+E[9]*z+E[13]),E[2]*x+E[6]*y+E[10]*z+E[14]);if(d>m)m=d;}}}
   return m;},
  // The tail is flexible: every point of it in the floor is pressed onto it, and every point an obstacle's box holds
  // out of it (pressDepth: a point inside the box along the line from R to its top, its bottom or its near side, one
  // deeper than R straight out to the near side; behind the box, past where the tail's way went into or through it,
  // back onto the face it went in by; behind the wall from a band's centre beside it, onto the centre's side); a box on
  // the floor goes down into it (a tail pressed onto the floor slid under the window's wall). In the motion's own frame
  // (root, its object), under the current bones, after set(). A pressed point's normal turns to the face it is pressed
  // onto, so a flattened tail is shaded flat. Before, only the root's and the base's points were pressed onto the
  // floor. The plan keeps a tail out of the body before the floor and the obstacle, and may leave it deep in the floor,
  // where it lies flattened (the skunk's plume under it after the window's roll, its bend 44.4 cm below the floor), or
  // in a wall its rest lies in, where it lies flat against the wall.
  squash(root,boxes=[]){if(!TAIL_PRESS.on)return;Ri.copy(root.matrixWorld).invert();for(const t of tails){const sk=t.part.skeleton;let moved=false;
   M.multiplyMatrices(Ri,t.part.matrixWorld).multiply(t.part.bindMatrixInverse).multiply(B.multiplyMatrices(sk.bones[t.hi].matrixWorld,sk.boneInverses[t.hi])).multiply(t.part.bindMatrix);Mi.copy(M).invert();w.copy(t.pivot).applyMatrix4(M);
   const n=t.n,N=t.sample.length,P=t.sqP??=new Float32Array(3*n),S=t.sqS??=new Float32Array(3*N),C=t.sqC??=new Float32Array(3*t.nb);
   if(!t.sqE||t.sqE.length!==boxes.length)t.sqE=boxes.map(()=>new Int8Array(t.nb));const E=t.sqE;
   for(let i=0;i<n;i++){v.fromBufferAttribute(t.pos,i).applyMatrix4(M);P[3*i]=v.x;P[3*i+1]=v.y;P[3*i+2]=v.z;}
   for(let k=0;k<N;k++){const i=t.sample[k];S[3*k]=P[3*i];S[3*k+1]=P[3*i+1];S[3*k+2]=P[3*i+2];}centresOf(t.sband,t.nb,S,N,C);
   for(let j=0;j<boxes.length;j++)spineWalk(boxes[j],w.x,w.y,w.z,C,t.nb,E[j]);
   for(let i=0;i<n;i++){let x=P[3*i],y=P[3*i+1],z=P[3*i+2],hit=-1;if(y<0){y=0;hit=3;}const s0=t.vband[i];
    for(let j=0;j<boxes.length;j++){const b=boxes[j];if(!(pressDepth(b,E[j],C,s0,w.x,w.y,x,y,z)>0))continue;x=pointFace.x;y=pointFace.y;hit=pointFace.f;}
    if(hit<0)continue;v.set(x,y,z).applyMatrix4(Mi);t.pos.setXYZ(i,v.x,v.y,v.z);moved=true;
    if(t.nrm){nf.fromArray(FACE_N[hit]).transformDirection(Mi);t.nrm.setXYZ(i,nf.x,nf.y,nf.z);}}
   if(moved){t.pos.needsUpdate=true;if(t.nrm)t.nrm.needsUpdate=true;}}},
  restore(){for(const t of tails){t.pos.array.set(t.base);t.pos.needsUpdate=true;if(t.nrm){t.nrm.array.set(t.baseN);t.nrm.needsUpdate=true;}}}};
}
// Clearance. Where the trunk, head or tail would go into the floor or the obstacle, the least correction takes it out.
// The torso (points riding the hips or spine, and a tail's root) moves the trunk. The head (points riding the head)
// turns within the neck, turning preferred to tilting and tilting to nodding; what the neck cannot clear the body bows
// from the hips for, and what is left moves the trunk. The tail bends about its root. A head turn, bow or tail bend is
// chosen once for each stretch of contact (up to 0.24 s: a body ducks once and stays ducked, so neighbouring moments
// cannot pull opposite ways) and eased in and out around it; a trunk move is spread so its full size holds through
// the contact. All are joined by quintic tracks. The motion reads fit.trunk(t) (a hips offset), fit.bow(t) (degrees
// of extra forward pelvis pitch), fit.head(t) ([nod, tilt, turn] in degrees, after its own head pose) and fit.tail(t)
// ([pitch, yaw] in degrees).
// The way out of an obstacle follows the crossing (stage(t)): straight back while approaching it; over it, the nearest
// of back, up or on; past it, the nearer of on or up. From under an overhead obstacle (a lintel) the way out is always
// down: duck. The floor always pushes up.
const EASE=.12,LIMBS=['leg-1','leg1','arm-1','arm1'];
// The arm and leg capsules the arms are kept off (fit.solveSelf): [from, to, radius(, gain)], points named per side.
const SELF_ARM=[['shoulder','elbow',.045,2],['elbow','wrist',.04,1.5],['wrist','palm',.045,1]],SELF_LEG=[['hip','knee',.075],['knee','ankle',.05],['ankle','toe',.03]];
// The closest points of segments p1q1 and p2q2 (Ericson, Real-Time Collision Detection 5.1.9).
function segments(p1,q1,p2,q2){const d1=q1.clone().sub(p1),d2=q2.clone().sub(p2),r=p1.clone().sub(p2),a=d1.dot(d1),e=d2.dot(d2),f=d2.dot(r);let s=0,t=0;
 if(a>1e-12||e>1e-12){if(a<=1e-12)t=clamp(f/e);else{const c=d1.dot(r);if(e<=1e-12)s=clamp(-c/a);else{const b=d1.dot(d2),den=a*e-b*b;s=den>1e-12?clamp((b*f-c*e)/den):0;t=(b*s+f)/e;
  if(t<0){t=0;s=clamp(-c/a);}else if(t>1){t=1;s=clamp((b-c)/a);}}}}
 const pa=p1.clone().addScaledVector(d1,s),pc=p2.clone().addScaledVector(d2,t);return {dist:pa.distanceTo(pc),pa,pc};}
const HEAD_TRY=[];for(let a=-40;a<=40;a+=10)for(let b=-60;b<=60;b+=15)for(let c=-48;c<=48;c+=12)HEAD_TRY.push([a,b,c]);
const headCost=h=>1.5*Math.abs(h[0])+1.2*Math.abs(h[1])+Math.abs(h[2]);HEAD_TRY.sort((x,y)=>headCost(x)-headCost(y));
const BOW_TRY=[];for(let b=-30;b<=45;b+=5)BOW_TRY.push(b);BOW_TRY.sort((x,y)=>Math.abs(x)-Math.abs(y));
const TAIL_TRY=[];for(let a=-150;a<=150;a+=10)for(let b=-120;b<=120;b+=10)TAIL_TRY.push([a,b]);TAIL_TRY.sort((x,y)=>Math.abs(x[0])+Math.abs(x[1])-Math.abs(y[0])-Math.abs(y[1]));
// How far a tail's bend may swing from one 20 ms sample to the next (degrees, each way): 2,000 degrees a second.
const TAIL_STEP=40;
export function createClearanceFit(duration,{step=.02}={}){
 const n=Math.max(2,Math.round(duration/step)+1),dt=duration/(n-1),times=Array.from({length:n},(_,k)=>k*dt);
 const ch={trunk:times.map(()=>[0,0,0]),bow:times.map(()=>[0]),head:times.map(()=>[0,0,0]),tail:times.map(()=>[0,0]),...Object.fromEntries(LIMBS.flatMap(id=>[[id,times.map(()=>[0,0,0])],['snap:'+id,times.map(()=>[0,0,0])]]))};let tracks=null,last=null;
 const at=(a,t)=>{const x=clamp(t/dt,0,n-1),i=Math.min(n-2,Math.floor(x)),u=x-i;return a[i].map((v,j)=>v+(a[i+1][j]-v)*u);};
 const get=k=>t=>tracks?tracks[k](clamp(t,0,duration)):at(ch[k],t);
 const W=Math.max(1,Math.round(.06/dt)),R=Math.max(1,Math.round(.1/dt)),R2=Math.max(1,Math.round(.25/dt)),CHUNK=Math.max(1,Math.round(.24/dt)),TAIL_CHUNK=Math.max(1,Math.round(.12/dt));
 // Spread a trunk move: hold the largest need within 2W samples, then two box blurs of W, so the full size holds
 // through the contact and eases in and out around it.
 function envelope(rows){const m=rows[0].length,out=rows.map(()=>new Array(m).fill(0));
  for(let j=0;j<m;j++)for(const sg of [1,-1]){let a=rows.map(r=>Math.max(0,sg*r[j]));if(!a.some(x=>x>0))continue;
   a=a.map((_,k)=>{let mx=0;for(let i=Math.max(0,k-2*W);i<=Math.min(n-1,k+2*W);i++)mx=Math.max(mx,a[i]);return mx;});
   for(let pass=0;pass<2;pass++)a=a.map((_,k)=>{let s=0;for(let i=k-W;i<=k+W;i++)s+=a[clamp(i,0,n-1)];return s/(2*W+1);});
   a.forEach((x,k)=>{out[k][j]+=sg*x;});}
  return out;}
 // Stretches of samples that need a part moved, cut to chunk samples (a tail, swept along faster, chooses more often):
 // [first, last].
 const runs=(flags,chunk=CHUNK)=>{const out=[];let s=-1;const close=e=>{for(let a=s;a<=e;a+=chunk)out.push([a,Math.min(e,a+chunk-1)]);s=-1;};
  flags.forEach((f,k)=>{if(f&&s<0)s=k;if(!f&&s>=0)close(k-1);});if(s>=0)close(n-1);return out;};
 // One value held through each stretch, eased in and out over r samples on either side (the nearer stretch wins),
 // softened over three samples where two stretches meet.
 function hold(list,m,r=R){const out=times.map(()=>new Array(m).fill(0)),dist=times.map(()=>Infinity);
  for(const {a,b,v}of list)for(let k=Math.max(0,a-r);k<=Math.min(n-1,b+r);k++){const d=k<a?a-k:k>b?k-b:0;if(d<dist[k]){dist[k]=d;const w=d?smooth(1-d/(r+1)):1;out[k]=v.map(x=>x*w);}}
  return out.map((r,k)=>r.map((x,j)=>(out[Math.max(0,k-1)][j]+x+out[Math.min(n-1,k+1)][j])/3));}
 // Corrections are zero at the start and the end, where the battle's own pose hands over.
 const ends=t=>smooth(Math.min(t,duration-t)/EASE);
 function solve({body,probe,tails,obstacles,poseAt,stage=()=>'over',free={},rounds=3,margin=.004,air=null}){
  const torso=[],head=[],hb=body.bones.head,hips=body.bones.hips;
  for(let i=0;i<probe.count;i++){const name=probe.names[probe.part[i]];if(/tail/.test(name)&&!tails?.isRoot(name,probe.vertex[i]))continue;const b=probe.boneNames[probe.bone[i]];if(b==='hips'||b==='spine')torso.push(i);else if(b==='head')head.push(i);}
  const inFoot=(x,z)=>obstacles.some(b=>x>b.min[0]&&x<b.max[0]&&z>b.min[2]&&z<b.max[2]);
  // How far a point is inside the floor or an obstacle along the way out (negative: clear of it), and that way; with
  // floor false, the obstacles alone (a tail's base, which squashes onto the floor).
  let st='over';
  const into=(p,out,floor=true)=>{let d=!floor||inFoot(p.x,p.z)?-Infinity:-p.y;out.set(0,1,0);
   for(const b of obstacles){const f=[p.x-b.min[0],b.max[0]-p.x,p.y-b.min[1],b.max[1]-p.y,p.z-b.min[2],b.max[2]-p.z],m=Math.min(...f);if(m<=d)continue;
    const k=b.min[1]>.5?2:st==='near'?0:st==='far'?(f[1]<=f[3]?1:3):[0,1,3].reduce((x,y)=>f[y]<f[x]?y:x),depth=m>0?f[k]:m;if(depth>d){d=depth;out.set(0,0,0).setComponent(k>>1,k&1?1:-1);}}return d;};
  const p=V(),way=V();
  // The body a tail keeps out of (createTailBend, fleshDepth), by its own probe: every point of every part not a tail's
  // (the fit's probe reads every other point, the tails' roots among them), every other one FLESH_GAP thick in groups by
  // the bone that carries it, each with a sphere about its points, made each sample, and every one for the columns.
  const FLESH_GAP=.005;
  const all=tails?.count?createSurfaceProbe(body.worker,{stride:1,include:q=>!/tail/.test(q.name)}):null;let allTris=null;
  const fleshPts=()=>{if(!all)return null;all.update();const att=tails.attachedOf(all),by=new Map();
   if(!allTris){const first=new Map(),tris=[],tp=[];for(let i=0;i<all.count;i++)if(!first.has(all.part[i]))first.set(all.part[i],i);
    for(const [pi,k] of first){const q=body.worker.parts.find(x=>x.name===all.names[pi]),ix=q.geometry.index,nn=ix?ix.count:q.geometry.attributes.position.count;for(let f=0;f<nn;f+=3){tris.push(k+(ix?ix.getX(f):f),k+(ix?ix.getX(f+1):f+1),k+(ix?ix.getX(f+2):f+2));tp.push(pi);}}
    allTris={tris:Uint32Array.from(tris),part:Uint16Array.from(tp)};}
   for(let i=0;i<all.count;i++){if(all.vertex[i]&1)continue;const b=all.bone[i];let g=by.get(b);if(!g)by.set(b,g={p:[],m:[]});g.p.push(all.x[i],all.y[i],all.z[i]);for(const A of att)g.m.push(A[i]);}
   const groups=[];for(const {p,m} of by.values()){const n=p.length/3;let cx=0,cy=0,cz=0;for(let k=0;k<p.length;k+=3){cx+=p[k]/n;cy+=p[k+1]/n;cz+=p[k+2]/n;}let r=0;for(let k=0;k<p.length;k+=3)r=Math.max(r,Math.hypot(p[k]-cx,p[k+1]-cy,p[k+2]-cz));
    groups.push({c:[cx,cy,cz],r:r+FLESH_GAP,gap:FLESH_GAP,p:Float32Array.from(p),m:Float32Array.from(m)});}
   groups.body={X:all.x,Y:all.y,Z:all.z,tris:allTris.tris,part:allTris.part};return groups;};
  const add=(name,need,free)=>{const sm=envelope(need);for(let k=0;k<n;k++){const f=(free?.(times[k])??1)*ends(times[k]);ch[name][k]=ch[name][k].map((v,j)=>v+sm[k][j]*f);}};
  // The trunk: the deepest torso point's way out at each sample.
  const torsoNeed=()=>times.map(t=>{st=stage(t);poseAt(t);probe.update();let deep=0,out=[0,0,0];
   for(const i of torso){p.set(probe.x[i],probe.y[i],probe.z[i]);const d=into(p,way)+margin;if(d>deep){deep=d;out=way.clone().multiplyScalar(d).toArray();}}return out;});
  // The head at every sample without its head turn or bow: the hips joint and side axis, the head joint, the head's
  // bare orientation, and each head point's place in the head's own frame.
  const bareHeads=()=>times.map(t=>{const s=stage(t);st=s;poseAt(t);probe.update();const cur=at(ch.head,t),curB=at(ch.bow,t)[0];
   const H=hips.getWorldPosition(V()),axis=V(0,0,1).applyQuaternion(hips.getWorldQuaternion(Q())),unbow=Q().setFromAxisAngle(axis,curB*DEG);
   const J=hb.getWorldPosition(V()),W0=hb.getWorldQuaternion(Q()),inv=W0.clone().invert(),l=new Float32Array(head.length*3);
   head.forEach((i,k)=>{p.set(probe.x[i],probe.y[i],probe.z[i]).sub(J).applyQuaternion(inv);l[3*k]=p.x;l[3*k+1]=p.y;l[3*k+2]=p.z;});
   return {st:s,H,axis,J:J.clone().sub(H).applyQuaternion(unbow).add(H),W:unbow.clone().multiply(W0).multiply(relQ(...cur).invert()),l};});
  // The deepest head point of a bare sample under a whole head turn c and bow b; visit sees every point.
  const headAt=(s,c,b,visit)=>{st=s.st;const Rh=s.W.clone().multiply(relQ(...c)),Rb=Q().setFromAxisAngle(s.axis,-b*DEG);let m=-Infinity;
   for(let k=0;k<s.l.length;k+=3){p.set(s.l[k],s.l[k+1],s.l[k+2]).applyQuaternion(Rh).add(s.J).sub(s.H).applyQuaternion(Rb).add(s.H);const d=into(p,way)+margin;if(visit)visit(p,d);if(d>m)m=d;}return m;};
  // One head turn and bow per stretch of contact; returns the trunk moves for what neither clears. Each is judged on
  // every sample whose turn or bow it moves, posed as the motion will play it: the stretch, a flight it is held
  // through, and its eases in and out, as hold() eases and softens them (with the stretches before it at their chosen
  // turns where the two meet) and as the motion frees the head and trunk (free, ends). Judged on the stretch alone, a
  // pass chose a turn whose ease carried the head into contact beside the stretch, the next pass joined that moment to
  // the stretch and chose again, and the passes ran out first: on the donkey's window, chin up for its ears in the
  // opening (0.84 to 0.96 s), then down (30 degrees, from 0.84), then further down (40, from 0.78), whose ease tipped
  // the ears forward into the lintel's face at 0.72 s, 8.7 cm up into it. Judged on its eases but not where two
  // stretches meet, the goat's head turned again after the balance took two turns that met at 2.10 s, and their
  // softened join left its horns 1.8 cm in the wall's far face. A moment still in contact once every stretch has
  // chosen joins its stretch, and the stretch is solved again (up to three passes). A stretch that clears nothing
  // pushes the trunk for every sample it judges that is in contact, its eases' too; a later stretch that clears such a
  // sample does not take that push back, and one that also pushes it replaces the push, deeper or not (no push arose on
  // any crossing traced).
  // keepBow: the head alone, against the bow as it is (fit.solveHead: the climb's, inside its balance after each round
  // that plans). air(t), if given: where nothing holds the body; a turn is held through a flight next to its stretch,
  // never turned there (eased out into the jump at the climb's push-off, it put 10 N on the flight's peak and 0.01 s
  // more over the limit), and two stretches in a row that meet inside one flight (every 20 ms sample from the end of
  // the one to the start of the next in the air) are one. Owned by two, a flight changed its turn in the air: the pig
  // foreman's head came within the fit's margin of the wall from 0.78 to 1.04 s, a run cut into stretches of CHUNK at
  // 1.00 s, inside its jump, and turned 12 degrees and nodded 10 there in 60 ms (up to 421 N·m of airborne phantom
  // torque, and 624 N, at 1.035 s). Joined wherever their meeting touched the air, or wherever both its ends were in
  // the air, stretches in two flights were joined across the ground between them: the horse's head held nodded 20
  // degrees from 0.80 to 4.0 s (its climb 80 readings against 40), the bull's nodded 20 and turned 12 from 0.7 to 4.6
  // s, its jump's stretch (from 0.66 s) joined to its drop's. solve takes air too, so the turn the balance is planned
  // with is held there before it as well (the climb passes its jump). A stretch that starts just after a flight still
  // eases its turn in over the flight's last samples (hold() softens over three, and the fit's track carries it between
  // its samples): the pig director's catch, 5.0 degrees at the jump's last sample before the balance and 5.2 in its
  // played flight's last 15 ms. Only the gate sees these rules (the test suite passes without them): the climbs are
  // gated again after any change to them.
  const solveHead=(keepBow=false,air=null)=>{const S=bareHeads(),B=keepBow?ch.bow.map(x=>x[0]):null,r=B?R2:R,inAir=k=>!!air?.(times[k]);
   let flags=S.map((s,k)=>head.length>0&&headAt(s,[0,0,0],B?B[k]:0)>0),pushes;
   for(let pass=0;pass<3;pass++){pushes=times.map(()=>[0,0,0]);const list=[];
    // the stretches, each with a flight within its ease (and no other stretch before it) joined to it
    const spans=runs(flags).map(([a,b])=>{let a2=a,b2=b;for(let k=b+1;k<=Math.min(n-1,b+r)&&!flags[k];k++)if(inAir(k)){b2=k;while(b2+1<n&&inAir(b2+1))b2++;break;}
     for(let k=a-1;k>=Math.max(0,a-r)&&!flags[k];k--)if(inAir(k)){a2=k;while(a2>0&&inAir(a2-1))a2--;break;}return [a2,b2];});
    for(let i=1;i<spans.length;){const p=spans[i-1],q=spans[i];let aloft=true;for(let k=Math.min(p[1],q[0]);k<=Math.max(p[1],q[0]);k++)if(!inAir(k)){aloft=false;break;}if(aloft){p[1]=Math.max(p[1],q[1]);spans.splice(i,1);}else i++;}
    // which stretch sets each sample's turn (out to r) and bow (out to R), as hold() does: nearest, ties to the earlier
    const owner=rad=>{const o=new Int32Array(n).fill(-1),w=new Float64Array(n),dd=new Float64Array(n).fill(Infinity);
     spans.forEach(([a,b],i)=>{for(let k=Math.max(0,a-rad);k<=Math.min(n-1,b+rad);k++){const d=k<a?a-k:k>b?k-b:0;if(d<dd[k]){dd[k]=d;o[k]=i;w[k]=d?smooth(1-d/(rad+1)):1;}}});return {o,w};};
    const OH=owner(r),OB=owner(R),fh=times.map(t=>(free.head?.(t)??1)*ends(t)),fb=times.map(t=>(free.trunk?.(t)??1)*ends(t)),E=Math.max(r,R)+1;
    for(const [i,[a2,b2]] of spans.entries()){
     // the samples this stretch sets and those of the stretch before it beside them (hold() softens over three
     // samples): [sample, its share of the turn, the turn the stretches before it set there, its share of the bow, the
     // bow set before]; the stretch first. A later stretch's part is taken as this one's until it chooses, and its own
     // samples are left to it: posed with no turn there, the next stretch's first samples stayed in contact whatever
     // this one chose, and the bull's window, its worst never clearing, took the far corner of the search (nod 40, tilt
     // -60, turn 48 degrees, bowed -5) for 1.88 to 2.10 s, where the next stretch's own turn cleared everything.
     const mine=j=>OH.o[j]===i||!B&&OB.o[j]===i,set=[];for(let k=Math.max(0,a2-E);k<=Math.min(n-1,b2+E);k++){
      if(!(mine(k)||(k>0&&mine(k-1)||k<n-1&&mine(k+1))&&OH.o[k]<i&&(B||OB.o[k]<i)))continue;
      let wh=0,wb=0,b0=0;const h0=[0,0,0];
      for(const j of [Math.max(0,k-1),k,Math.min(n-1,k+1)]){const oh=OH.o[j],ob=OB.o[j];
       if(oh>=i)wh+=OH.w[j]/3;else if(oh>=0)for(let x=0;x<3;x++)h0[x]+=list[oh].c[x]*OH.w[j]/3;
       if(ob>=i)wb+=OB.w[j]/3;else if(ob>=0)b0+=list[ob].bw*OB.w[j]/3;}
      if(wh>0||!B&&wb>0)set.push([k,wh*fh[k],h0.map(x=>x*fh[k]),wb*fb[k],b0*fb[k]]);}
     const far=k=>k<a2?a2-k:k>b2?k-b2:0;set.sort((x,y)=>far(x[0])-far(y[0]));
     const worst=(c,bw,stop,visit)=>{let m=-Infinity;for(const [k,wh,h0,wb,b0] of set){m=Math.max(m,headAt(S[k],[h0[0]+c[0]*wh,h0[1]+c[1]*wh,h0[2]+c[2]*wh],B?B[k]:b0+bw*wb,visit&&((q,d)=>visit(k,d))));if(m>=stop)break;}return m;};
     let c=[0,0,0],low=Infinity;for(const h of [[0,0,0],...HEAD_TRY]){const m=worst(h,0,low);if(m<=0){c=h;low=m;break;}if(m<low){low=m;c=h;}}
     let bw=0;if(low>0&&!B){let lowB=Infinity;for(const x of BOW_TRY){const m=worst(c,x,lowB);if(m<=0){bw=x;lowB=m;break;}if(m<lowB){lowB=m;bw=x;}}
      if(lowB>0){const deep=new Float64Array(n);worst(c,bw,Infinity,(k,d)=>{if(d>deep[k]){deep[k]=d;pushes[k]=way.clone().multiplyScalar(d).toArray();}});}}
     list.push({a:a2,b:b2,c,bw});}
    const hv=hold(list.map(q=>({a:q.a,b:q.b,v:q.c})),3,r),bv=hold(list.map(q=>({a:q.a,b:q.b,v:[q.bw]})),1);
    for(let k=0;k<n;k++){const e=ends(times[k]);ch.head[k]=hv[k].map(v=>v*(free.head?.(times[k])??1)*e);if(!B)ch.bow[k]=[bv[k][0]*(free.trunk?.(times[k])??1)*e];}
    const more=S.map((s,k)=>!flags[k]&&head.length>0&&headAt(s,ch.head[k],ch.bow[k][0])>0);if(!more.some(Boolean))break;flags=flags.map((f,k)=>f||more[k]);}
   return pushes;};
  // The tail, soft, follows from moment to moment: the bend nearest the one before that clears, relaxing back toward
  // rest (a fifth per 20 ms) while nothing touches. It is followed forward from rest at the start and backward from rest
  // at the end, the two joined where they agree best, so it leaves and rejoins the battle's own tail; then softened over
  // three samples. Returns the trunk moves for what no bend clears (a rump that passes too low over the obstacle lifts
  // for its tail).
  // The tail's path planned over the whole motion (Viterbi) on the candidate grid: out of contact at the least swing,
  // leaving rest and coming back to it as the followed path does (from the nearest bend that clears where rest is held
  // down), drifting home (DRIFT a degree a sample) where nothing touches; a centimetre in for one sample outweighs a 200
  // degree swing. Planned with GAP to spare (the body moves between the samples), no faster than TAIL_STEP a sample,
  // and within NEAR of anything one grid step (10 degrees) a sample: planned at the full step there, the skunk's plume
  // swept 8 cm through the lintel between two samples that cleared. A step must clear half way too (under the poses at
  // both its ends and between them, H): one that does not is charged as its depth and the path planned again, up to
  // four times. Each bend's points are bent once and every sample's frame carries them; a sample where no tail can reach
  // anything, or a bend whose points all lie farther than NEAR from everything, is clear without its points. Returns the
  // path and the trunk moves for what it leaves in contact, as the followed one does.
  // into's depth without its way out or any allocation, for the planner's table (the same stage rules; into allocated
  // the six face distances and spread them, four times the planner's whole cost)
  const depthAt=(x,y,z,floor=true)=>{let d=floor?-y:-Infinity;for(const b of obstacles)if(x>b.min[0]&&x<b.max[0]&&z>b.min[2]&&z<b.max[2]){d=-Infinity;break;}
   for(const b of obstacles){const f0=x-b.min[0],f1=b.max[0]-x,f2=y-b.min[1],f3=b.max[1]-y,m=Math.min(f0,f1,f2,f3,z-b.min[2],b.max[2]-z);if(m<=d)continue;
    if(m<=0){d=m;continue;}const k=b.min[1]>.5?2:st==='near'?0:st==='far'?(f1<=f3?1:3):(f0<=f1?(f0<=f3?0:3):(f1<=f3?1:3)),depth=k===0?f0:k===1?f1:k===2?f2:f3;if(depth>d)d=depth;}return d;};
  // The planner weighs the body too (createTailBend, fleshDepth): a bend within GAP of it counts as in contact, as one
  // within GAP of the floor or an obstacle does, and its depth there (DA) is weighed by that depth times (1 + depth /
  // DSQ), so a plan takes a long brush of an arm before a short pass through it; the floor's and the obstacles' depth
  // is weighed as before (weighing them so too moved the bull's tail 54 cm on the low wall, no arm near it; so past
  // 2 cm alone, the plan ended the skunk's low wall and climb with its plume 19.6 and 92.3 cm off rest, clear of the
  // wall its rest lies in). Weighed by its depth alone, the plan swung the skunk's plume through its right forearm as
  // it squats after the window's roll (15.6 cm deep at 3.26 to 3.38 s), the near-contact step keeping it from the bends
  // that clear. The body is weighed on top of the floor, and its depth past the margin W times over: the tail is
  // flexible against the floor, the body is not (taken as the larger of the two, a bend in the body cost nothing more
  // where it was deeper in the floor: the skunk's plume 1.4 to 5 cm in its overalls after the window's roll, with bends
  // 9.5 to 11.2 cm clear of the body there, deeper in the floor, which squash presses flat). The plan starts and ends
  // at rest unless the body holds it off: the swing left at either end costs END a degree, against one a degree to move
  // there, and END is 2,000, as much as 10 cm of the floor or the obstacle for a sample, for the play presses the tail
  // flat against them (at 2 a degree, charged once, a plan stayed 90 degrees off rest at the bull's low wall's end,
  // rest clear for the last 0.2 s; charged at both ends, the skunk's plume ended its three crossings 34 to 154 cm off
  // rest, swung clear of the wall its rest lies in, and the battle stance took it back in one frame), and as much as a
  // sample of 0.2 to 0.7 cm in the body (as the body's margin runs from 3 cm to none), so it outweighs light contact
  // there (no crossing ends in it). Where rest lies in a wall, the plan keeps the tail clear of it while it can and
  // comes home at the near-contact step in the last samples (the skunk's plume at the window's and the low wall's ends
  // in their last 45 and 60 ms, at the climb's in its last 0.22 s, up to 21 cm in a frame), the press taking its points
  // onto the wall's faces as it goes. The GAP to the body is no more than the unbent tail's own clearance from it at
  // that sample: the trousers 1 to 3.5 cm from a small tail at rest put the rest in contact, and the plan bent the
  // rabbit's tail to (40, -120), 12 cm in its overalls.
  const planTail=(S,H)=>{const GAP=.03,NEAR=.05,G=TAIL_GRID,DA=[],DM=times.map(()=>0);const NB=25,NA=31,m=G.length,cache=tails.bends(G),reach=tails.reach();
   // the followed path's own clearance at each sample, from the floor and the obstacle and from the body: where that
   // path is clear, the plan's margins are no more, so its bend is clear to the plan too (with the full GAP, the
   // follower's bend 1 cm off the wall at the skunk's low wall's end, rest 10 cm in it, read as contact, and the plan
   // swung the plume 160 degrees off rest there)
   const FC=times.map((_,k)=>{st=S[k].st;const c0=ch.tail[k];let mo=-Infinity;tails.world(c0[0]*DEG,c0[1]*DEG,(v,soft)=>{const e=depthAt(v.x,v.y,v.z,!soft)+margin;if(e>mo)mo=e;},S[k].F);mo=Math.max(mo,tails.through(obstacles,S[k].F,c0[0],c0[1])+margin);
    const mf=S[k].flesh?tails.fleshDepth(S[k].flesh,c0[0]*DEG,c0[1]*DEG,gridAt(c0[0],c0[1])):-Infinity;return [mo>0?GAP:Math.min(GAP,-mo),mf>0?GAP:Math.min(GAP,-mf)];});
   // each bend's depth at each sample: the deepest of its points in the floor or the obstacle (depthAt, inside a
   // box), or past where its way out went into or through a box (through: what squash presses back). A depth counts
   // only above -NEAR (as that much, and as near), so a row is read only where it can come up to that: an eighth of a
   // bend's points (slices) whose sphere lies more than that much over the floor and outside every box, as the least
   // face distance there can rise by no more than its radius, is not read, nor a band whose press through() shows can
   // reach no further (its cut); full, every point (TAIL_TABLE.check).
   const SL=tails.slices(),EI=tails.eighths(),floorRow=(k,full)=>{st=S[k].st;const F=S[k].F,d=new Float32Array(m).fill(-Infinity),GK=FC[k][0];
    const free=reach.every((r,j)=>{const E=F[j].elements,sc=Math.max(Math.hypot(E[0],E[1],E[2]),Math.hypot(E[4],E[5],E[6]),Math.hypot(E[8],E[9],E[10])),P=r.pivot.clone().applyMatrix4(F[j]),R=r.len*sc+margin+GAP+.01;if(P.y<R)return false;
     return obstacles.every(b=>Math.hypot(Math.max(b.min[0]-P.x,0,P.x-b.max[0]),Math.max(b.min[1]-P.y,0,P.y-b.max[1]),Math.max(b.min[2]-P.z,0,P.z-b.max[2]))>R);});
    if(!free)for(let j=0;j<reach.length;j++){const E=F[j].elements,soft=reach[j].soft,sc=Math.max(Math.hypot(E[0],E[1],E[2]),Math.hypot(E[4],E[5],E[6]),Math.hypot(E[8],E[9],E[10])),P=reach[j].pivot,sl=SL[j],ei=EI[j],op=opNorm(E);for(let c=0;c<m;c++){const pts=cache[j][c],N3=pts.length-4;let mx=d[c];
     {const x=pts[N3],y=pts[N3+1],z=pts[N3+2],R=pts[N3+3]*sc+margin+GAP+NEAR,X=E[0]*x+E[4]*y+E[8]*z+E[12],Y=E[1]*x+E[5]*y+E[9]*z+E[13],Z=E[2]*x+E[6]*y+E[10]*z+E[14];
      if(Y>R&&obstacles.every(o=>Math.hypot(Math.max(o.min[0]-X,0,X-o.max[0]),Math.max(o.min[1]-Y,0,Y-o.max[1]),Math.max(o.min[2]-Z,0,Z-o.max[2]))>R))continue;}
     for(let s=0;s<8;s++){const o=32*c+4*s,R=sl[o+3];if(R<0)continue;
      if(!full){const x=sl[o]+P.x,y=sl[o+1]+P.y,z=sl[o+2]+P.z,X=E[0]*x+E[4]*y+E[8]*z+E[12],Y=E[1]*x+E[5]*y+E[9]*z+E[13],Z=E[2]*x+E[6]*y+E[10]*z+E[14],r=(R+1e-6)*op;
       let ub=r-Y;for(const b of obstacles){const f=Math.min(X-b.min[0],b.max[0]-X,Y-b.min[1],b.max[1]-Y,Z-b.min[2],b.max[2]-Z)+r;if(f>ub)ub=f;}if(ub+margin+GK<=-NEAR-1e-9)continue;}
      for(const i of ei[s]){const q=3*i,x=pts[q],y=pts[q+1],z=pts[q+2];const dd=depthAt(E[0]*x+E[4]*y+E[8]*z+E[12],E[1]*x+E[5]*y+E[9]*z+E[13],E[2]*x+E[6]*y+E[10]*z+E[14],!soft[i])+margin+GK;if(dd>mx)mx=dd;}}
     {const th=tails.through(obstacles,F,G[c][0],G[c][1],c,j,full?-Infinity:-NEAR-margin-GK-1e-9)+margin+GK;if(th>mx)mx=th;}d[c]=mx;}}
    return d;};
   // and the body's (fleshTable); with TAIL_TABLE.check each row is read in full as well and the two compared
   const D=times.map((_,k)=>{const d=floorRow(k,false);if(TAIL_TABLE.check)tableCheck(d,floorRow(k,true),NEAR);
    const da=DA[k]=new Float32Array(m).fill(-Infinity);if(S[k].flesh){const mg=Math.min(GAP,Math.max(0,-tails.fleshDepth(S[k].flesh,0,0,REST)),FC[k][1]);const kept=tails.fleshTable(S[k].flesh,mg,da,NEAR+GAP);DM[k]=mg;
     if(TAIL_TABLE.check){const memo=S[k].flesh.memo,full=new Float32Array(m);for(let c=0;c<m;c++)full[c]=(memo[c]===memo[c]&&!kept[c]?memo[c]:tails.fleshDepthAt(S[k].flesh,G[c][0]*DEG,G[c][1]*DEG,c))+mg;tableCheck(da,full,NEAR);}}
    return d;});
   const DEPTH=2e4,DSQ=.02,DRIFT=.05,reachStep=TAIL_STEP/10,cost=new Float64Array(m),prev=new Float64Array(m),from=times.map(()=>new Int16Array(m));
   const W=10,END=2000,body=x=>x>0?x*(1+x/DSQ):0,swing=c=>Math.abs(G[c][0])+Math.abs(G[c][1]),node=(k,c)=>{const d=D[k][c],a=DA[k][c];return DEPTH*((d>0?d:0)+body(a)+(W-1)*body(a-DM[k]))+DRIFT*swing(c);};
   const pen=times.map(()=>null),path=new Int16Array(n),viterbi=()=>{for(let c=0;c<m;c++)cost[c]=node(0,c)+END*swing(c);
    for(let k=1;k<n;k++){prev.set(cost);const pk=pen[k],Dk=D[k],Dp=D[k-1];for(let c=0;c<m;c++){const ia=Math.floor(c/NB),ib=c%NB,nearC=Dk[c]>-NEAR||DA[k][c]>-NEAR;let best=Infinity,arg=-1;
      for(let da=-reachStep;da<=reachStep;da++){const ja=ia+da;if(ja<0||ja>=NA)continue;for(let db=-reachStep;db<=reachStep;db++){const jb=ib+db;if(jb<0||jb>=NB)continue;const c2=ja*NB+jb;if((nearC||Dp[c2]>-NEAR||DA[k-1][c2]>-NEAR)&&(da*da>1||db*db>1))continue;const v2=prev[c2]+10*(Math.abs(da)+Math.abs(db))+(pk?.get(c2*m+c)||0);if(v2<best){best=v2;arg=c2;}}}
      cost[c]=best+node(k,c);from[k][c]=arg;}}
    let last=Infinity;for(let c=0;c<m;c++)if(cost[c]+END*swing(c)<last){last=cost[c]+END*swing(c);path[n-1]=c;}
    for(let k=n-1;k>0;k--)path[k-1]=from[k][path[k]];};
   // a step's depth half way, under the poses at both its ends and between them, and the body's alone, which its charge
   // weighs W - 1 times over again, as a sample's
   const midDepth=(k,a,b)=>{let mx=-Infinity,fb=-Infinity;const ma=(a[0]+b[0])/2,mb=(a[1]+b[1])/2;for(const X of [S[k-1],H[k],S[k]]){st=X.st;tails.world(ma*DEG,mb*DEG,(v,soft)=>{mx=Math.max(mx,into(v,way,!soft)+margin);},X.F);const fl=tails.fleshDepth(X.flesh,ma*DEG,mb*DEG);mx=Math.max(mx,tails.through(obstacles,X.F,ma,mb)+margin,fl);fb=Math.max(fb,fl);}return [mx,fb];};
   for(let it=0;it<4;it++){viterbi();let found=false;
    for(let k=1;k<n;k++){const a=G[path[k-1]],b=G[path[k]];if(a[0]===b[0]&&a[1]===b[1])continue;const [d,fb]=midDepth(k,a,b);if(d>0){(pen[k]??=new Map()).set(path[k-1]*m+path[k],DEPTH*(d+(W-1)*body(fb))+1e3);found=true;}}
    if(!found)break;}
   const out=times.map((_,k)=>G[path[k]].slice()),pushes=times.map(()=>[0,0,0]);
   for(let k=0;k<n;k++)if(D[k][path[k]]>0){st=S[k].st;let deep=0;tails.world(G[path[k]][0]*DEG,G[path[k]][1]*DEG,(v,soft)=>{const dd=into(v,way,!soft)+margin;if(dd>deep){deep=dd;pushes[k]=way.clone().multiplyScalar(dd).toArray();}},S[k].F);}
   return {out,pushes};};
  // planned: where the followed path leaves the tail in contact as the fit measures it (into() plus the margin above 0,
  // so a tail within the margin of the floor or an obstacle counts: 4 mm on the climb), or in the body (within FLESH_GAP
  // of it, or inside it: fleshDepth above 0; the body is weighed in the planned pass alone, which moves nothing else: in
  // the fit's own passes it moved the trunk, and the skunk's window read 250 instants over the gate's limits, not 90), at
  // a sample or half way to one,
  // the planned one replaces it (after the balance, or the climb's inside it, where the tail moves nothing else; the
  // fit's own passes keep the followed one and the trunk moves it asks).
  const solveTail=(planned=false)=>{const S=times.map(t=>{st=stage(t);poseAt(t);const F=tails.frame();return {st,F,flesh:planned?tails.fleshPrep(fleshPts(),F):null};});
   const follow=order=>{const out=new Array(n),pushes=times.map(()=>[0,0,0]);let cur=[0,0];
    for(const k of order){st=S[k].st;const depth=(a,b,visit)=>{let m=-Infinity;tails.world(a*DEG,b*DEG,(v,soft)=>{const d=into(v,way,!soft)+margin;if(visit)visit(d);if(d>m)m=d;},S[k].F);return Math.max(m,tails.fleshDepth(S[k].flesh,a*DEG,b*DEG,gridAt(a,b)));};
     const rest=cur.map(v=>Math.round(.8*v));
     if(depth(...rest)<=0)cur=rest;
     // The nearest bend within TAIL_STEP that clears, and clears half way there from the bend before; else the least deep
     // of them: a tail held down stays pressed against what holds it. Taken from the whole range, the nearest bend that
     // cleared swung the tail through the floor between two samples (the cow's 13 cm for 10 ms; the dog's 230 degrees,
     // 22 cm in).
     else{const near=c=>Math.abs(c[0]-cur[0])+Math.abs(c[1]-cur[1])+.25*(Math.abs(c[0])+Math.abs(c[1]));let best=null,low=Infinity,end=null,fall=cur,fallLow=depth(...cur);
      for(const c of TAIL_TRY.filter(c=>Math.abs(c[0]-cur[0])<=TAIL_STEP&&Math.abs(c[1]-cur[1])<=TAIL_STEP).sort((x,y)=>near(x)-near(y))){const d=depth(...c);if(d<=0){if(depth((c[0]+cur[0])/2,(c[1]+cur[1])/2)<=0){best=c;low=d;break;}end??=c;}else if(d<fallLow){fallLow=d;fall=c;}}
      if(!best){if(end){best=end;low=0;}else{best=fall;low=fallLow;}}
      cur=best;if(low>0){let deep=0;depth(...best,d=>{if(d>deep){deep=d;pushes[k]=way.clone().multiplyScalar(d).toArray();}});}}
     out[k]=cur;}
    return {out,pushes};};
   const f=follow(times.map((_,k)=>k)),b=follow(times.map((_,k)=>n-1-k));
   let join=0,gap=Infinity;for(let k=0;k<n;k++){const g=Math.abs(f.out[k][0]-b.out[k][0])+Math.abs(f.out[k][1]-b.out[k][1]);if(g<=gap){gap=g;join=k;}}
   // Joined, the two follows may disagree: no faster than TAIL_STEP a sample either way, the swing spread over the samples.
   let out=times.map((_,k)=>(k<=join?f.out[k]:b.out[k]).slice()),pushes=times.map((_,k)=>k<=join?f.pushes[k]:b.pushes[k]);
   for(let k=1;k<n;k++)for(const j of [0,1])out[k][j]=clamp(out[k][j],out[k-1][j]-TAIL_STEP,out[k-1][j]+TAIL_STEP);
   for(let k=n-2;k>=0;k--)for(const j of [0,1])out[k][j]=clamp(out[k][j],out[k+1][j]-TAIL_STEP,out[k+1][j]+TAIL_STEP);
   for(let k=0;k<n;k++)ch.tail[k]=out[k].map((v,j)=>(out[Math.max(0,k-1)][j]+v+out[Math.min(n-1,k+1)][j])/3*smooth(Math.min(times[k],duration-times[k])/(EASE/2)));
   // Where the join or the softening left a bend in contact, the nearest bend that clears replaces it.
   for(let k=0;k<n;k++){st=S[k].st;const depth=(a,b)=>{let m=-Infinity;tails.world(a*DEG,b*DEG,(v,soft)=>{m=Math.max(m,into(v,way,!soft)+margin);},S[k].F);return Math.max(m,tails.fleshDepth(S[k].flesh,a*DEG,b*DEG,gridAt(a,b)));},c0=ch.tail[k];
    if(depth(...c0)<=0||depth(...out[k])>0)continue;const near=c=>Math.abs(c[0]-c0[0])+Math.abs(c[1]-c0[1]);
    for(const c of [out[k],...TAIL_TRY.filter(c=>Math.abs(c[0]-c0[0])<=TAIL_STEP&&Math.abs(c[1]-c0[1])<=TAIL_STEP).sort((x,y)=>near(x)-near(y))])if(depth(...c)<=0){ch.tail[k]=c;break;}}
   // Followed from moment to moment, a tail held down stays pressed against what holds it: the cow's, sat on in the
   // window's roll, was pinned at the grid's corner 3 cm in the floor, the clear side 180 degrees away.
   if(planned){const H=times.map((t,k)=>{if(!k)return null;const h=(times[k-1]+t)/2;st=stage(h);poseAt(h);const F=tails.frame();return {st,F,flesh:tails.fleshPrep(fleshPts(),F)};});
    const deep=(X,c)=>{st=X.st;let m=-Infinity;tails.world(c[0]*DEG,c[1]*DEG,(v,soft)=>{m=Math.max(m,into(v,way,!soft)+margin);},X.F);m=Math.max(m,tails.through(obstacles,X.F,c[0],c[1])+margin);return Math.max(m,tails.fleshDepth(X.flesh,c[0]*DEG,c[1]*DEG,gridAt(c[0],c[1])));};
    if(ch.tail.some((c,k)=>deep(S[k],c)>0||k&&deep(H[k],[(c[0]+ch.tail[k-1][0])/2,(c[1]+ch.tail[k-1][1])/2])>0)){const plan=planTail(S,H);
     // eased to rest at both ends as the followed path is; where that leaves a bend in contact, the plan's own
     for(let k=0;k<n;k++){const e=smooth(Math.min(times[k],duration-times[k])/(EASE/2)),c0=plan.out[k].map(v=>v*e);ch.tail[k]=e<1&&deep(S[k],c0)>0?plan.out[k]:c0;}
     return plan.pushes;}}
   return pushes;};
  // Each round the torso moves the trunk, then the head, against the moved trunk, turns, bows and moves it for what is
  // left, then the tail bends and lifts it for what is left; a last pass fits the head and tail to the finished trunk.
  for(let r=0;r<rounds;r++){add('trunk',torsoNeed(),free.trunk);add('trunk',solveHead(false,air),free.trunk);if(tails?.count)add('trunk',solveTail(),free.trunk);}
  solveHead(false,air);if(tails?.count)solveTail();
  // The tail again on the finished motion, for moves made since (a seat set on the floor, the balance): bent for the
  // trunk as it now is, with no trunk move for what no bend clears. Fitted only before them, the tails went 2 to 13 cm
  // into the floor as the body rocked and sat.
  // The report is taken again either way: after the balance it reads the motion as played (the traversal test's caps).
  // The climb fits its head and tail inside its balance, after each round that plans, with no report there ({report:
  // false}), and takes the report alone after it (fit.measure).
  fit.solveTail=({report:rep=true}={})=>{if(tails?.count){tracks=null;solveTail(true);build();}if(rep)report();return fit;};
  // The head again on the balanced motion (its one caller, the climb, fits it inside its balance after each round that
  // plans, before the last hip search, the refine and the 1 ms pass): turned for the body as the balance left it, the
  // bow kept (the balance was planned with it) and the turn eased over R2 (eased over R, the climb's push-off turn
  // asked 123 N of the crouch: 17% of the body's weight; over R2, 65 N). The balance's turn put the long heads 4 to 8
  // cm into the climb's wall at the push-off and the landing, where the fit before it saw them clear.
  fit.solveHead=({air,report:rep=true}={})=>{tracks=null;solveHead(true,air);build();if(rep)report();return fit;};
  fit.measure=()=>{report();return fit;};
  // Limbs: the points riding a limb's bones move its end target out (a planted palm rises to lie on the sill, a hoof
  // drops under the lintel, a leg lifts over the wall top). They are fitted afterwards (solveLimbs), once the motion has
  // given its limbs their steady bend directions. planted(id, t) gives [weight, surface normal] for a limb's end; over a
  // half, only the end's own points count (moving a planted hand cannot clear its forearm on an edge: that is the
  // bend's work), and a planted end's need is taken as the pose takes its offset, out along the normal only. Counted
  // whole, the need the pose would not apply grew round on round to 21 cm and folded the arms in the reach to the catch.
  const limbPts=Object.fromEntries(LIMBS.map(id=>[id,[]])),endPts=Object.fromEntries(LIMBS.map(id=>[id,[]]));
  for(let i=0;i<probe.count;i++){const m=probe.boneNames[probe.bone[i]].match(/^(upperArm|forearm|hand|fingers|thigh|shin|hoof)(-?1)$/);if(!m)continue;const id=(/^(thigh|shin|hoof)$/.test(m[1])?'leg':'arm')+m[2];limbPts[id].push(i);if(/^(hand|fingers|hoof)$/.test(m[1]))endPts[id].push(i);}
  const limbNeed=planted=>{const need=Object.fromEntries(LIMBS.map(id=>[id,[]]));
   for(const t of times){st=stage(t);poseAt(t);probe.update();for(const id of LIMBS){const [pw,pn]=planted?.(id,t)||[0,null];let deep=0,out=V();for(const i of(pw>.5?endPts:limbPts)[id]){p.set(probe.x[i],probe.y[i],probe.z[i]);const d=into(p,way)+margin;if(d>deep){deep=d;out=way.clone().multiplyScalar(d);}}
     if(pw>0&&pn){const N=V(...pn).normalize(),along=Math.max(0,out.dot(N));out.multiplyScalar(1-pw).addScaledVector(N,along*pw);}need[id].push(out.toArray());}}
   return need;};
  const build=()=>{tracks=Object.fromEntries(Object.keys(ch).map(k=>[k,track(times.map((t,i)=>[t,...ch[k][i]]))]));};
  // What is left after fitting, on the same grid: the deepest torso, head, tail and limb points (a tail's as the fit
  // bends it, before the play presses it: into, and through, which reads a point through the wall past its far face).
  const report=()=>{const left=Object.fromEntries(['trunk','head','tail',...LIMBS].map(k=>[k,{depth:0,t:0}]));
   for(const t of times){st=stage(t);poseAt(t);probe.update();const note=(k,d)=>{if(d>left[k].depth)left[k]={depth:d,t};};
    for(const i of torso){p.set(probe.x[i],probe.y[i],probe.z[i]);note('trunk',into(p,way));}
    for(const i of head){p.set(probe.x[i],probe.y[i],probe.z[i]);note('head',into(p,way));}
    for(const id of LIMBS)for(const i of limbPts[id]){p.set(probe.x[i],probe.y[i],probe.z[i]);note(id,into(p,way));}
    if(tails?.count){const [a,b]=fit.tail(t);tails.world(a*DEG,b*DEG,(v,soft)=>note('tail',into(v,way,!soft)));note('tail',tails.through(obstacles,tails.frame(),a,b));}}
   fit.report=left;};
  fit.solveLimbs=({rounds:limbRounds=3,planted=null}={})=>{tracks=null;for(let r=0;r<limbRounds;r++){const need=limbNeed(planted);for(const id of LIMBS)add(id,need[id],free.limbs);}build();report();return fit;};
  // fit.report is what the motion as it stood at the last solve leaves in the floor and the obstacles. The traversals'
  // balance (and the window's seat band) move the body after the fit, so each takes it again on the balanced motion
  // (fit.solveTail; the climb, whose head and tail are fitted inside its balance, fit.measure): taken before, it read
  // the climb's heads clear that went 5 to 8 cm into its wall (docs/tactics/NATURAL-TRAVERSAL.md, seventh part).
  // Arms clear of the legs: each arm's capsules (the phantom-wrench rig's: upper arm .045, forearm .04, hand .045) are
  // kept off both legs' (thigh .075, shank .05, hoof .03) by moving the arm's end out the way the two part, twice the
  // overlap for the upper arm and one and a half for the forearm (moving the hand moves the elbow about half as far; at
  // one for one, three rounds left a bull's forearm 8 cm in its shin), a planted hand left where it is.
  // For a crouch that draws the knees up to the chest, where no hand-placed arm stays clear of them for long.
  fit.solveSelf=({rounds:selfRounds=6,planted=null,margin:gap=.005}={})=>{tracks=null;for(let r=0;r<selfRounds;r++){const need={'arm-1':[],arm1:[]};
    for(const t of times){st=stage(t);const P=poseAt(t);for(const s of [-1,1]){const id='arm'+s,pw=planted?.(id,t)?.[0]||0;let best=V();
     // The forearm and hand are kept off the upper trunk too (chest to neck, .14): kept off a raised thigh alone, a hand
     // was pushed up across the chest (the rabbit's 18 cm into it). The lower trunk is where a hand may rest (the rig
     // leaves a hand or forearm against it out).
     const push=(q,o,gain)=>{const u=q.pa.clone().sub(q.pc),len=u.length();if(len<1e-9)return;u.multiplyScalar(o*gain*(1-pw)/len);if(u.lengthSq()>best.lengthSq())best=u;};
     if(pw<.5)for(const [a,b,ra,gain]of SELF_ARM){for(const L of [-1,1])for(const [c,d,rb]of SELF_LEG){const q=segments(P[a+s],P[b+s],P[c+L],P[d+L]),o=ra+rb+gap-q.dist;if(o>0)push(q,o,gain);}
      if(a!=='shoulder'){const q=segments(P[a+s],P[b+s],P.chest,P.neck),o=ra+.14+gap-q.dist;if(o>0)push(q,o,gain);}}
     need[id].push(best.toArray());}}
   for(const id of ['arm-1','arm1'])add(id,need[id],free.limbs);}build();report();return fit;};
  // Planted ends sit on their surface. Each planted end's lowest point, along its surface's normal, is put SNAP off the
  // surface it rests on, both ways: the phantom-wrench rig counts a contact only within 1 cm, and a palm keyed a fixed
  // height up hovered 1 to 3 cm over a top while a toe-down hoof lifted by the clearance hovered 4 cm over the floor,
  // so the gate read hand-supported stretches as flight. planted(id, t) gives [weight, normal]; the snap is weighted by
  // it, smoothed over three samples, and given to the pose unmasked (fit.plant).
  const SNAP=.002,lift=(q,N)=>{
   if(N.y>.5){let s=inFoot(q.x,q.z)?-Infinity:0;for(const b of obstacles)if(q.x>b.min[0]&&q.x<b.max[0]&&q.z>b.min[2]&&q.z<b.max[2]&&b.max[1]<=q.y+.06)s=Math.max(s,b.max[1]);return s===-Infinity?Infinity:q.y-s;}
   const ax=Math.abs(N.x)>.5?0:2,o=2-ax,sg=Math.sign(N.getComponent(ax));let best=Infinity;
   for(const b of obstacles){if(q.y<b.min[1]||q.y>b.max[1]||q.getComponent(o)<b.min[o]||q.getComponent(o)>b.max[o])continue;const h=sg*(q.getComponent(ax)-(sg<0?b.min[ax]:b.max[ax]));if(h>-.06&&h<best)best=h;}
   return best;};
  // The snap is measured where the end is fully planted (and near its surface) and fades in and out with the plant
  // from the nearest such sample, so it rides the approach and the release (switched on at half planted, it jerked the
  // wrists at 200 m/s^2 for 10 ms).
  fit.solvePlants=({planted=null,rounds=2}={})=>{if(!planted)return fit;tracks=null;
   for(let r=0;r<rounds;r++){const fix=times.map(()=>({})),full=LIMBS.map(()=>new Array(n).fill(null)),wt=LIMBS.map(()=>new Array(n).fill(0));
    times.forEach((t,k)=>{const ws=LIMBS.map(id=>planted(id,t));ws.forEach(([w],j)=>{wt[j][k]=w||0;});if(!ws.some(([w])=>w>.98))return;st=stage(t);poseAt(t);probe.update();
     LIMBS.forEach((id,j)=>{const [w,nrm]=ws[j];if(!(w>.98)||!nrm)return;const N=V(...nrm).normalize();let low=Infinity;
      for(const i of endPts[id]){p.set(probe.x[i],probe.y[i],probe.z[i]);const h=lift(p,N);if(h<low)low=h;}
      if(low<.06)full[j][k]=N.multiplyScalar(SNAP-low).toArray();});});
    LIMBS.forEach((id,j)=>{for(let k=0;k<n;k++){if(!(wt[j][k]>0))continue;let a=k,b=k;while(a>=0&&!full[j][a]&&wt[j][a]>0)a--;while(b<n&&!full[j][b]&&wt[j][b]>0)b++;
     const src=full[j][k]||(a>=0&&full[j][a]&&(b>=n||!full[j][b]||k-a<=b-k)?full[j][a]:b<n?full[j][b]:null);if(src)fix[k][id]=src.map(x=>x*smooth(wt[j][k])*ends(times[k]));}});
    for(const id of LIMBS){const key='snap:'+id,raw=times.map((_,k)=>fix[k][id]||[0,0,0]);
     for(let k=0;k<n;k++){const sm=[0,0,0];for(let d=-1;d<=1;d++){const q=raw[clamp(k+d,0,n-1)];for(let c=0;c<3;c++)sm[c]+=q[c]/3;}ch[key][k]=ch[key][k].map((v,c)=>v+sm[c]);}}
    build();}
   report();return fit;};
  build();report();return fit;}
 const fit={trunk:t=>V(...get('trunk')(t)),bow:t=>get('bow')(t)[0],head:get('head'),tail:get('tail'),limb:(id,t)=>V(...get(id)(t)),plant:(id,t)=>V(...get('snap:'+id)(t)),report:null,solve,solveLimbs:()=>fit,solvePlants:()=>fit,solveTail:()=>fit,solveHead:()=>fit};
 return fit;
}
// The rig's obstacle boxes (phantom-wrench rigs/traversal.mjs): one tile wide on the edge at x = edge.
export const edgeBoxes=(edge,half,spans)=>spans.map(([y0,y1])=>({min:[edge-half,y0,-.5],max:[edge+half,y1,.5]}));
