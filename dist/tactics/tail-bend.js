import * as T from './vendor/three.module.js';
// A tail's bend about its root, shared by the crossings' planner (traversal-fit.js, createTailBend) and the battle
// stance (battle-posture.js), so a crossing's last frame and the stance put every point of a tail in the same place
// (docs/tactics/NATURAL-TRAVERSAL.md, part 50).
const DEG=Math.PI/180,Y=new T.Vector3(0,1,0),Z=new T.Vector3(0,0,1);
// Within TAIL_ROOT of its reach a point is the tail's root, which no bend moves.
export const TAIL_ROOT=.35;
// The root: the tail's points nearest the hips joint, in the mesh's bind space, taken through the bind matrix, so
// wherever the animal stands when made (three.js refreshes bindMatrixInverse from where the mesh stands now: made at
// (7, 0, 7) through it, the skunk's root lay 0.73 m off; at the world's origin the two are bit-equal on every tail). The
// tail as it lies when made: as made, for the battle gives a journey the tail back first (posture.resetTail). A
// point's reach runs from 0 at the root to 1 at 45% of the tail's length (5 cm at least), and its blend, how much of a
// bend it takes, from 0 at TAIL_ROOT of its reach.
export function tailBendBasis(part,hips){
 const pos=part.geometry.attributes.position,base=Float32Array.from(pos.array),sk=part.skeleton,hi=sk.bones.indexOf(hips),n=pos.count,V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
 if(hi<0)throw Error(`A tail bends about the hips joint, and ${part.name}'s skeleton has none`);
 const joint=V().applyMatrix4(sk.boneInverses[hi].clone().invert()).applyMatrix4(part.bindMatrix.clone().invert()),P=i=>V(base[3*i],base[3*i+1],base[3*i+2]);
 const dist=Array.from({length:n},(_,i)=>P(i).distanceTo(joint)),near=Math.min(...dist),pivot=V();let m=0;
 for(let i=0;i<n;i++)if(dist[i]<near+.025){pivot.add(P(i));m++;}pivot.divideScalar(m);
 const len=Math.max(...Array.from({length:n},(_,i)=>P(i).distanceTo(pivot))),r1=Math.max(.05,.45*len);
 const reach=Float32Array.from({length:n},(_,i)=>T.MathUtils.smoothstep(P(i).distanceTo(pivot),.015,r1)),blend=reach.map(r=>T.MathUtils.smoothstep(r,TAIL_ROOT,1));
 return {base,hi,n,pivot,len,r1,reach,blend};
}
// The turn of a point of blend b by a bend (pitch about the tail's side, then yaw about up, in radians), into q.
export const tailTurn=(q,qz,pitch,yaw,b)=>q.setFromAxisAngle(Y,yaw*b).multiply(qz.setFromAxisAngle(Z,pitch*b));
// The stance's bend (pitch, yaw in degrees, on the planner's 10-degree grid) for a tail whose rest stands in a wall, a
// window's lintel or a low wall on the edge behind the unit's tile. The skunk's plume stands upright behind it and at
// rest reaches 50 to 66 cm back, so there the stance stood it 5.1, 7.7 and 8.0 cm deep in the window's lintel, the low
// wall and the climb's wall (34, 42 and 172 of its 502 points), 8.2 cm out through the wall's far face. Pitch -10, yaw
// 30 leaves none of its points in any of the three, or in a 2 m wall on that edge, none deeper in the body than at rest,
// and moves the plume 35.5 cm at most; its mirror (yaw -30) leaves 51, 46 and 187 points in. It rests the plume against
// the right sleeve without going into it (0.4 cm off it in the crossings' last frame), which the planner reads as
// contact, so the window's and the low wall's plans come into it only in their last samples (the climb's is held off
// by its wall). No other mammal's tail at rest reaches the wall from its tile.
export const TAIL_WALL_BEND=Object.freeze({skunk:Object.freeze([-10,30])});
// The bend a crossing's tail ends in (fit.solve's tailEnd): every crossing leaves its obstacle on the edge behind the
// unit, so the stance's wall bend, or rest.
export const tailEndBend=profile=>TAIL_WALL_BEND[profile?.id]??[0,0];
// The stance's wall bend for one animal: apply(amount) turns each point of its tail as it lies now (the stance writes
// its rest, or its prone bend, first) by amount times the bend about the root, its normals with it; nothing at 0 or
// for an animal without one. At 1 on the tail at rest it puts every point exactly where createTailBend's set does.
export function createTailWallBend(worker,profile){
 const bend=TAIL_WALL_BEND[profile?.id];if(!bend)return {bend:null,apply(){}};
 const hips=worker.bones.find(b=>b.name==='hips'),q=new T.Quaternion(),qz=new T.Quaternion(),v=new T.Vector3(),pitch=bend[0]*DEG,yaw=bend[1]*DEG;
 const tails=worker.parts.filter(p=>/tail/.test(p.name)).map(part=>({part,...tailBendBasis(part,hips)}));
 return {bend,apply(amount){const k=T.MathUtils.clamp(amount||0,0,1);if(!k)return;
  for(const t of tails){const a=t.part.geometry.attributes,P=a.position,N=a.normal;
   for(let i=0;i<t.n;i++){const r=tailTurn(q,qz,k*pitch,k*yaw,t.blend[i]);v.set(P.getX(i)-t.pivot.x,P.getY(i)-t.pivot.y,P.getZ(i)-t.pivot.z).applyQuaternion(r).add(t.pivot);P.setXYZ(i,v.x,v.y,v.z);
    if(N){v.set(N.getX(i),N.getY(i),N.getZ(i)).applyQuaternion(r);N.setXYZ(i,v.x,v.y,v.z);}}
   P.needsUpdate=true;if(N)N.needsUpdate=true;}}};
}
