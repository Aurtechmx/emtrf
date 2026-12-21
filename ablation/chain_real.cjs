#!/usr/bin/env node
'use strict';
/**
 * A real smoothing and simplification chain (rules: docs/RULES_ADDITIONAL_TESTS.md, D21).
 * Usage: node ablation/chain_real.cjs
 * Step 1: one pass of Chaikin corner cutting (ratio 1/4), end vertices kept. Step 2: Douglas-Peucker
 * on the smoothed line. Each step writes its records either by the contract (meet of its sources) or
 * by a shortcut; all four combinations are scored against the meet of the original edges.
 * Output: results/chain_real_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('./second_set.cjs');
const {A}=S;
const {typedMeet}=require('../js-study/reference/compiled/typedEvidenceOperators.js');
const M='raw-measured-support',I='geometric-interpolation-support',CHS=[M,I],SEED=20261221,P_MISSING=0.05,THR=[66,33];
const applies=(e,k)=>e.provenance===k||e.provenance==='X';

/** Typed record of one original edge; drop names a channel whose value is missing. */
function sourceRecord(e,id,drop){
  const support={},applicability={};
  for(const [k,ch] of [['M',M],['I',I]]){applicability[ch]={applicable:applies(e,k)};if(applies(e,k)&&drop!==k)support[ch]=e.typed[k]/100;}
  return {provenance:e.provenance==='X'?['measured','interpolated']:[e.provenance==='M'?'measured':'interpolated'],support,applicability,lineage:[id]};
}
/** Chaikin corner cutting, ends kept: vertices and, per new edge, the original edges it comes from. */
function chaikin(v){
  const n=v.length-1,pts=[v[0]],src=[];
  for(let i=0;i<n;i++){
    const p=v[i],q=v[i+1];
    pts.push({x:0.75*p.x+0.25*q.x,y:0.75*p.y+0.25*q.y});src.push(i===0?[0]:[i-1,i]); // into Q_i: along edge 0, or across the corner at vertex i
    pts.push({x:0.25*p.x+0.75*q.x,y:0.25*p.y+0.75*q.y});src.push([i]);              // Q_i to R_i: on edge i
  }
  pts.push(v[n]);src.push([n-1]);                                                    // R_(n-1) to the end: on the last edge
  return {pts,src};
}
const st=(r,ch)=>r.support[ch]!=null?r.support[ch]:(r.unavailable||[]).includes(ch)?'unavailable':'none';
const sameRecord=(a,b)=>CHS.every(ch=>st(a,ch)===st(b,ch))&&a.provenance.join()===b.provenance.join()&&[...a.lineage].sort().join()===[...b.lineage].sort().join();
/** How record r falls short of reference ref: more support, a missing provenance type, a missing lineage entry. */
function shortfall(r,ref){
  const more=CHS.some(ch=>{const x=st(r,ch),y=st(ref,ch);return typeof x==='number'&&(y==='unavailable'||(typeof y==='number'&&x>y+1e-12));});
  const prov=ref.provenance.some(p=>!r.provenance.includes(p)),lin=new Set(r.lineage),lineage=ref.lineage.some(l=>!lin.has(l));
  return {more,prov,lineage,any:more||prov||lineage};
}
const passes=(r,t)=>typeof st(r,M)==='number'&&r.support[M]>=t/100&&r.provenance.length===1&&r.provenance[0]==='measured';
function distToLine(p,line){let best=Infinity;for(let j=0;j<line.length-1;j++){const a=line[j],b=line[j+1],dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy;
  const t=l2>0?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l2)):0;best=Math.min(best,Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy)));}return best;}

const COMBOS=[['conforming','conforming'],['conforming','shortcut'],['shortcut','conforming'],['shortcut','shortcut']];
function runSet(sites){
  const geom={lines:0,sourceVertices:0,smoothedVertices:0,simplifiedVertices:0,largestDistanceCells:0};
  const acc=COMBOS.map(([s1,s2])=>({smoothing:s1,simplification:s2,segments:0,promotion:0,provenanceLoss:0,lineageIncomplete:0,differsFromTruth:0,
    step1Records:0,step1Failing:0,step1ByKind:{support:0,provenance:0,lineage:0},step2Failing:0,step2ByKind:{support:0,provenance:0,lineage:0},
    query:Object.fromEntries(THR.map(t=>[t,{scored:0,qualifying:0,fa:0,ca:0}]))}));
  const comp={recorded:{compared:0,different:0},missing:{compared:0,different:0,unavailableOutputs:0,droppedValues:0}};
  const rng=S.mulberry32(SEED);
  for(const site of sites)site.runs.forEach((run,li)=>{
    const {pts,src}=chaikin(run.vertices),keep=A.dpIndices(pts,site.tol),outLine=keep.map(i=>pts[i]);
    geom.lines++;geom.sourceVertices+=run.vertices.length;geom.smoothedVertices+=pts.length;geom.simplifiedVertices+=keep.length;
    for(const p of run.vertices)geom.largestDistanceCells=Math.max(geom.largestDistanceCells,distToLine(p,outLine)/site.tol);
    const drop=S.dropOneValue(run.edges,rng,P_MISSING),len=pts.slice(1).map((p,k)=>Math.hypot(p.x-pts[k].x,p.y-pts[k].y));
    for(const variant of ['recorded','missing']){
      const orig=run.edges.map((e,k)=>sourceRecord(e,`${site.id}:${li}:${k}`,variant==='missing'?drop[k]:null));
      if(variant==='missing')comp.missing.droppedValues+=drop.filter(Boolean).length;
      const meetOf=src.map(s=>typedMeet(s.map(k=>orig[k])));                 // what a conforming smoother writes; also each smoothed edge's own reference
      const firstOf=src.map(s=>typedMeet([orig[s[0]]]));                      // shortcut: the first source only
      const segs=[];for(let j=0;j<keep.length-1;j++){const a=keep[j],b=keep[j+1],ks=[];for(let k=src[a][0];k<=src[b-1].at(-1);k++)ks.push(k);segs.push({a,b,truth:typedMeet(ks.map(k=>orig[k]))});}
      COMBOS.forEach(([s1,s2],ci)=>{
        const step1=s1==='conforming'?meetOf:firstOf;
        if(variant==='missing'&&ci!==0)return;
        const o=acc[ci];
        if(variant==='recorded')step1.forEach((r,k)=>{o.step1Records++;const f=shortfall(r,meetOf[k]);if(f.any)o.step1Failing++;if(f.more)o.step1ByKind.support++;if(f.prov)o.step1ByKind.provenance++;if(f.lineage)o.step1ByKind.lineage++;});
        for(const {a,b,truth} of segs){
          const received=step1.slice(a,b),full=typedMeet(received),rec=s2==='conforming'?full:typedMeet([received[0],received.at(-1)]);
          if(ci===0){const c=comp[variant];c.compared++;if(!sameRecord(rec,truth))c.different++;if(variant==='missing'&&CHS.some(ch=>st(rec,ch)==='unavailable'))c.unavailableOutputs++;}
          if(variant!=='recorded')continue;
          o.segments++;const f=shortfall(rec,truth);if(f.more)o.promotion++;if(f.prov)o.provenanceLoss++;if(f.lineage)o.lineageIncomplete++;if(!sameRecord(rec,truth))o.differsFromTruth++;
          const g=shortfall(rec,full);if(g.any)o.step2Failing++;if(g.more)o.step2ByKind.support++;if(g.prov)o.step2ByKind.provenance++;if(g.lineage)o.step2ByKind.lineage++;
          for(const t of THR){const q=o.query[t],acc2=passes(rec,t);for(let k=a;k<b;k++){const ok=passes(meetOf[k],t);q.scored+=len[k];if(ok)q.qualifying+=len[k];if(acc2){if(ok)q.ca+=len[k];else q.fa+=len[k];}}}
        }
      });
    }
  });
  geom.largestDistanceCells=S.round(geom.largestDistanceCells,3);
  const rows=acc.map(o=>{const pct=x=>S.round(100*x/o.segments,2);
    return {smoothing:o.smoothing,simplification:o.simplification,segments:o.segments,supportPromotion:o.promotion,supportPromotionPct:pct(o.promotion),provenanceLoss:o.provenanceLoss,provenanceLossPct:pct(o.provenanceLoss),
      lineageIncomplete:o.lineageIncomplete,lineageIncompletePct:pct(o.lineageIncomplete),recordsDifferingFromTruth:o.differsFromTruth,
      step1Records:o.step1Records,step1Failing:o.step1Failing,step1FailingByKind:o.step1ByKind,step2Failing:o.step2Failing,step2FailingByKind:o.step2ByKind,
      query:Object.fromEntries(THR.map(t=>{const q=o.query[t];return [t,{scoredKm:S.round(q.scored/1000,3),qualifyingKm:S.round(q.qualifying/1000,3),falseAcceptM:S.round(q.fa,2),falseAcceptPerKm:S.round(1000*q.fa/q.scored,2),retentionPct:q.qualifying?S.round(100*q.ca/q.qualifying,2):null}];}))};});
  return {...geom,vertexReductionPct:S.round(100*(geom.sourceVertices-geom.simplifiedVertices)/geom.sourceVertices,1),combinations:rows,composition:comp};
}
const sets={fourCrops:runSet(A.DATASETS.map(d=>({id:d.id,...S.buildRuns(d)})))};
const specs=S.sampleSpecs();
if(specs)sets.sample=runSet(specs.map(d=>{const R=S.tryRuns(d);return {id:d.id,runs:R?R.runs:[],tol:R?R.tol:1};}));
const all=Object.values(sets),cc=s=>s.combinations[0];
const checks={conformingChainEqualsTruth:all.every(s=>s.composition.recorded.different===0&&s.composition.recorded.compared>0),
  conformingChainEqualsTruthWithMissingValues:all.every(s=>s.composition.missing.different===0&&s.composition.missing.unavailableOutputs>0),
  conformingChainPassesBothAudits:all.every(s=>cc(s).step1Failing===0&&cc(s).step2Failing===0&&cc(s).supportPromotion===0&&cc(s).provenanceLoss===0&&cc(s).lineageIncomplete===0&&THR.every(t=>cc(s).query[t].falseAcceptM===0))};
fs.writeFileSync(path.join(S.ROOT,'results','chain_real_r1.json'),JSON.stringify({driver:'a real smoothing and simplification chain',rules:'docs/RULES_ADDITIONAL_TESTS.md, D21',
  steps:{smoothing:'Chaikin corner cutting, one pass, ratio 1/4, end vertices kept',simplification:'Douglas-Peucker on the smoothed line, production distance rule, one-cell tolerance'},
  missingValues:{probability:P_MISSING,generator:'mulberry32',seed:SEED},checks,sets},null,1)+'\n');
for(const [n,s] of Object.entries(sets)){
  console.log(`${n}: ${s.lines} lines; vertices ${s.sourceVertices} -> ${s.smoothedVertices} -> ${s.simplifiedVertices} (${s.vertexReductionPct} % fewer than the source); largest distance ${s.largestDistanceCells} cells`);
  for(const r of s.combinations)console.log(`  ${r.smoothing.padEnd(10)} + ${r.simplification.padEnd(10)} seg ${r.segments} prom ${r.supportPromotionPct}% loss ${r.provenanceLossPct}% lineage ${r.lineageIncompletePct}% | audit step1 ${r.step1Failing}/${r.step1Records} step2 ${r.step2Failing} | t66 FA ${r.query[66].falseAcceptPerKm} ret ${r.query[66].retentionPct} | t33 FA ${r.query[33].falseAcceptPerKm} ret ${r.query[33].retentionPct}`);
  console.log(`  composition: recorded ${JSON.stringify(s.composition.recorded)} missing ${JSON.stringify(s.composition.missing)}`);
}
console.log(JSON.stringify(checks));
if(!Object.values(checks).every(Boolean))process.exitCode=1;
