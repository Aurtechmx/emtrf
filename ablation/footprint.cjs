#!/usr/bin/env node
'use strict';
/**
 * Footprint of a simplified segment (rules: docs/RULES_ADDITIONAL_TESTS.md, D22).
 * Usage: node ablation/footprint.cjs
 * A block is the square between four neighbouring cell centres. The source blocks of an output
 * segment are the blocks of the edges it replaces; its footprint is the set of blocks whose
 * interior the chord crosses. Detection: footprint not within the source blocks. Operators: DP with
 * a second split test, U (no unsupported block crossed) or S (no block outside the source blocks).
 * A single source edge can itself break the condition (the line-joining step snaps end points closer
 * than 1e-3 cell together); such an edge cannot be split, is counted, and is reported (amendment to D22).
 * Output: results/footprint_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('./second_set.cjs');
const {A}=S;
const THR=[66,33];

/** Meet of two block-level records {M, I, prov}; a channel one side lacks is taken from the other. */
function meet2(a,b){const mn=(x,y)=>x==null?y:y==null?x:Math.min(x,y);return {M:mn(a.M,b.M),I:mn(a.I,b.I),prov:new Set([...a.prov,...b.prov])};}
/** How the footprint-closed record differs from the complete-source record. */
function differs(cs,fc){
  const lower=(cs.M!=null&&fc.M<cs.M)||(cs.I!=null&&fc.I<cs.I),prov=fc.prov.size>cs.prov.size,channel=(cs.M==null&&fc.M!=null)||(cs.I==null&&fc.I!=null);
  return {lower,prov,channel,any:lower||prov||channel,dropM:cs.M!=null&&fc.M<cs.M?cs.M-fc.M:null};
}
/** Cell-based test of Methods S11: does the chord pass through a cell with no supported elevation? */
function overUnsupportedCell(dtm,grid,p,q){
  const L=grid.cellSizeM,dx=q.x-p.x,dy=q.y-p.y;
  const c0=Math.max(0,Math.floor((Math.min(p.x,q.x)-grid.originH1)/L)),c1=Math.min(grid.cols-1,Math.floor((Math.max(p.x,q.x)-grid.originH1)/L));
  const r0=Math.max(0,Math.floor((Math.min(p.y,q.y)-grid.originH2)/L)),r1=Math.min(grid.rows-1,Math.floor((Math.max(p.y,q.y)-grid.originH2)/L));
  for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++){
    const i=r*grid.cols+c;if(!(dtm.coverage[i]===0||!Number.isFinite(dtm.z[i])))continue;
    const x0=grid.originH1+c*L,y0=grid.originH2+r*L;let t0=0,t1=1,ok=true;
    for(const [d,lo,hi,o] of [[dx,x0,x0+L,p.x],[dy,y0,y0+L,p.y]]){
      if(Math.abs(d)<1e-15){if(o<=lo||o>=hi){ok=false;break;}continue;}
      let a=(lo-o)/d,b=(hi-o)/d;if(a>b)[a,b]=[b,a];t0=Math.max(t0,a);t1=Math.min(t1,b);if(t1-t0<=1e-9){ok=false;break;}
    }
    if(ok)return true;
  }
  return false;
}
/** Footprint of the chord between vertices a and b of a line: {off: blocks outside sourceBlocks, unsupported: whether one of them is unsupported}. */
function chordFootprint(R,line,a,b,sourceBlocks){
  const off=[];let unsupported=false;
  for(const blk of S.footprint(R.grid,line.vertices[a],line.vertices[b])){if(sourceBlocks.has(blk))continue;const rec=S.blockRecord(R.dtm,R.grid,blk);if(rec==null)unsupported=true;else off.push(rec);}
  return {off,unsupported,breaks:unsupported||off.length>0};
}
/** DP with a second split test: a chord within tolerance is still split at its farthest vertex when test(a, b) is true. */
function dpGuarded(v,tol,test){
  const keep=[0];
  (function rec(a,b){
    if(b>a+1){let md=-1,idx=-1;for(let i=a+1;i<b;i++){const d=A.lineDistance(v[i],v[a],v[b]);if(d>md){md=d;idx=i;}}
      if(md>tol||test(a,b)){rec(a,idx);rec(idx,b);return;}}
    keep.push(b);
  })(0,v.length-1);
  return keep;
}

function emptyAcc(){return {lines:0,sourceVertices:0,segments:0,multiEdge:0,breaks:0,crossUnsupported:0,recordDiffers:0,lowerSupport:0,addedProvenance:0,addedChannel:0,dropsM:[],
  cellBasedOverUnsupported:0,query:Object.fromEntries(THR.map(t=>[t,{scored:0,qualifying:0,csAccepted:0,csCa:0,fcCa:0,acceptedThenRejected:0}])),
  variants:Object.fromEntries(['DP','U','S'].map(k=>[k,{retainedVertices:0,segments:0,stillBreaking:0,singleEdgeBreaking:0,query:Object.fromEntries(THR.map(t=>[t,{qualifying:0,ca:0}]))}]))};}

/** line: {vertices, edges (records with typed, provenance), blocks: per edge the Set of its source blocks}. */
function scoreLine(R,line,acc,withVariants){
  const n=line.edges.length,own=line.edges.map(e=>S.recordOf([e])),len=line.edges.map((_,k)=>S.edgeLen(line,k));
  const srcBlocks=(a,b)=>{const s=new Set();for(let k=a;k<b;k++)for(const x of line.blocks[k])s.add(x);return s;};
  acc.lines++;acc.sourceVertices+=line.vertices.length;
  const keep=line.keep||A.dpIndices(line.vertices,R.tol);
  for(let j=0;j<keep.length-1;j++){
    const a=keep[j],b=keep[j+1],cs=S.recordOf(line.edges.slice(a,b)),fp=chordFootprint(R,line,a,b,srcBlocks(a,b));
    acc.segments++;if(b-a>1)acc.multiEdge++;
    if(overUnsupportedCell(R.dtm,R.grid,line.vertices[a],line.vertices[b]))acc.cellBasedOverUnsupported++;
    let fc=cs;for(const r of fp.off)fc=meet2(fc,r);
    if(fp.breaks){acc.breaks++;if(fp.unsupported)acc.crossUnsupported++;const d=differs(cs,fc);
      if(d.any)acc.recordDiffers++;if(d.lower)acc.lowerSupport++;if(d.prov)acc.addedProvenance++;if(d.channel)acc.addedChannel++;if(d.dropM!=null)acc.dropsM.push(d.dropM);}
    for(const t of THR){const q=acc.query[t],pc=S.passes(cs,t),pf=!fp.unsupported&&S.passes(fc,t);
      for(let k=a;k<b;k++){const ok=S.passes(own[k],t);q.scored+=len[k];if(ok)q.qualifying+=len[k];if(pc){q.csAccepted+=len[k];if(ok)q.csCa+=len[k];if(!pf)q.acceptedThenRejected+=len[k];}if(pf&&ok)q.fcCa+=len[k];}}
  }
  if(!withVariants)return;
  const tests={DP:null,U:(a,b)=>chordFootprint(R,line,a,b,srcBlocks(a,b)).unsupported,S:(a,b)=>chordFootprint(R,line,a,b,srcBlocks(a,b)).breaks};
  for(const [name,test] of Object.entries(tests)){
    const kp=test?dpGuarded(line.vertices,R.tol,test):A.dpIndices(line.vertices,R.tol),v=acc.variants[name];
    v.retainedVertices+=kp.length;
    for(let j=0;j<kp.length-1;j++){const a=kp[j],b=kp[j+1];v.segments++;if(test&&test(a,b)){if(b-a>1)v.stillBreaking++;else v.singleEdgeBreaking++;}
      const pc=S.passes(S.recordOf(line.edges.slice(a,b)),66),pc33=S.passes(S.recordOf(line.edges.slice(a,b)),33);
      for(let k=a;k<b;k++){for(const [t,p] of [[66,pc],[33,pc33]]){const ok=S.passes(own[k],t);if(ok){v.query[t].qualifying+=len[k];if(p)v.query[t].ca+=len[k];}}}}
  }
}
function finish(acc,withVariants){
  const pct=(x,d)=>d?S.round(100*x/d,2):null;
  const o={lines:acc.lines,sourceVertices:acc.sourceVertices,segments:acc.segments,segmentsReplacingMoreThanOneEdge:acc.multiEdge,
    breakingFootprintCondition:acc.breaks,breakingPctOfSegments:pct(acc.breaks,acc.segments),breakingPctOfMultiEdge:pct(acc.breaks,acc.multiEdge),
    crossingUnsupportedBlock:acc.crossUnsupported,footprintClosedRecordDiffers:acc.recordDiffers,differsPctOfSegments:pct(acc.recordDiffers,acc.segments),
    lowerSupport:acc.lowerSupport,addedProvenanceType:acc.addedProvenance,addedChannel:acc.addedChannel,
    medianDropInMeasuredSupport:acc.dropsM.length?S.round(S.quant(acc.dropsM,.5),1):null,segmentsWithLowerMeasuredSupport:acc.dropsM.length,
    cellBasedChordsOverUnsupportedCell:acc.cellBasedOverUnsupported,
    query:Object.fromEntries(THR.map(t=>{const q=acc.query[t];return [t,{scoredKm:S.round(q.scored/1000,3),qualifyingKm:S.round(q.qualifying/1000,3),acceptedCompleteSourceKm:S.round(q.csAccepted/1000,3),
      acceptedThenRejectedM:S.round(q.acceptedThenRejected,2),acceptedThenRejectedPerKm:S.round(1000*q.acceptedThenRejected/q.scored,2),
      retentionCompleteSourcePct:pct(q.csCa,q.qualifying),retentionFootprintClosedPct:pct(q.fcCa,q.qualifying)}];}))};
  if(withVariants)o.operators=Object.fromEntries(Object.entries(acc.variants).map(([k,v])=>[k,{retainedVertices:v.retainedVertices,segments:v.segments,multiEdgeSegmentsStillBreakingOwnCondition:v.stillBreaking,singleSourceEdgesBreakingIt:v.singleEdgeBreaking,
    retention66Pct:pct(v.query[66].ca,v.query[66].qualifying),retention33Pct:pct(v.query[33].ca,v.query[33].qualifying)}]));
  return o;
}
function linesOf(R){return R.runs.map(run=>({vertices:run.vertices,edges:run.edges,blocks:run.edges.map(e=>new Set([S.blockOfEdge(R.grid,e)]))}));}
/** The conforming output of D21 as lines over the smoothed vertices: each smoothed edge has the meet of its sources and their blocks. */
function chainLinesOf(R){
  return R.runs.map(run=>{
    const v=run.vertices,n=v.length-1,pts=[v[0]],src=[];
    for(let i=0;i<n;i++){const p=v[i],q=v[i+1];pts.push({x:0.75*p.x+0.25*q.x,y:0.75*p.y+0.25*q.y});src.push(i===0?[0]:[i-1,i]);pts.push({x:0.25*p.x+0.75*q.x,y:0.25*p.y+0.75*q.y});src.push([i]);}
    pts.push(v[n]);src.push([n-1]);
    const edges=src.map(s=>{const r=S.recordOf(s.map(k=>run.edges[k]));return {typed:{M:r.M,I:r.I},provenance:r.prov.size===2?'X':[...r.prov][0]};});
    return {vertices:pts,edges,blocks:src.map(s=>new Set(s.map(k=>S.blockOfEdge(R.grid,run.edges[k]))))};
  });
}
function runSites(specs,builder,withVariants){
  const per=[],pool=emptyAcc();
  for(const spec of specs){const R=S.tryRuns(spec);if(!R)continue;const a=emptyAcc();
    for(const line of builder(R)){scoreLine(R,line,a,withVariants);scoreLine(R,line,pool,withVariants);}
    per.push({site:spec.label||spec.id,...finish(a,withVariants)});}
  return {perSite:per,pooled:finish(pool,withVariants)};
}
/** Constructed case (amendment to D22): a line bends round the corner of an unsupported block and the
 *  chord that replaces it cuts that corner. No field chord crosses an unsupported block, so this is
 *  where the U split test is executed. Grid 6 x 6 cells of 1 unit; cell (2, 2) has no elevation. */
function fixture(){
  const grid={originH1:0,originH2:0,cols:6,rows:6,cellSizeM:1},n=36,dtm={cols:6,rows:6,coverage:new Uint8Array(n).fill(2),z:new Float64Array(n),confidence:new Float32Array(n).fill(80)};
  dtm.coverage[2*6+2]=0;dtm.z[2*6+2]=NaN;
  const vertices=[{x:0.5,y:3.0},{x:1.4,y:3.6},{x:3.0,y:3.6}],R={grid,dtm,tol:1};
  const edges=[0,1].map(()=>({typed:{M:80,I:null},provenance:'M'})),blocks=[0,1].map(k=>new Set(S.footprint(grid,vertices[k],vertices[k+1])));
  const line={vertices,edges,blocks},src=(a,b)=>{const s=new Set();for(let k=a;k<b;k++)for(const x of blocks[k])s.add(x);return s;};
  const fp=(a,b)=>chordFootprint(R,line,a,b,src(a,b)),count=(kp,f)=>{let c=0;for(let j=0;j<kp.length-1;j++)if(f(fp(kp[j],kp[j+1])))c++;return c;};
  const dp=A.dpIndices(vertices,1),u=dpGuarded(vertices,1,(a,b)=>fp(a,b).unsupported),s=dpGuarded(vertices,1,(a,b)=>fp(a,b).breaks);
  return {sourceEdgesOverUnsupportedBlock:[0,1].filter(k=>[...blocks[k]].some(b=>S.blockRecord(dtm,grid,b)==null)).length,
    dpSegments:dp.length-1,dpSegmentsOverUnsupportedBlock:count(dp,f=>f.unsupported),uSegments:u.length-1,uSegmentsOverUnsupportedBlock:count(u,f=>f.unsupported),sSegments:s.length-1,sSegmentsBreaking:count(s,f=>f.breaks)};
}
function main(){
  const out={driver:'footprint of a simplified segment',rules:'docs/RULES_ADDITIONAL_TESTS.md, D22',sets:{}};
  out.sets.fourCrops=runSites(A.DATASETS,linesOf,true);
  out.sets.fourCropsChain=runSites(A.DATASETS,chainLinesOf,false);
  const specs=S.sampleSpecs();
  if(specs){const a=runSites(specs,linesOf,true),b=runSites(specs,chainLinesOf,false);out.sets.sample={crops:a.perSite.length,pooled:a.pooled,cropsBreaking:a.perSite.filter(s=>s.breakingFootprintCondition>0).length,
    cropsWhereRecordDiffers:a.perSite.filter(s=>s.footprintClosedRecordDiffers>0).length};out.sets.sampleChain={crops:b.perSite.length,pooled:b.pooled};}
  const ops=Object.values(out.sets).filter(s=>s.pooled.operators).map(s=>s.pooled.operators);
  out.fixture=fixture();
  out.checks={operatorsMeetTheirOwnCondition:ops.every(o=>o.U.multiEdgeSegmentsStillBreakingOwnCondition===0&&o.S.multiEdgeSegmentsStillBreakingOwnCondition===0),
    fixtureDetectedAndSplit:out.fixture.dpSegmentsOverUnsupportedBlock===1&&out.fixture.uSegmentsOverUnsupportedBlock===0&&out.fixture.uSegments===2&&out.fixture.sSegmentsBreaking===0,
    publishedCellBasedCountReproduced:out.sets.fourCrops.pooled.cellBasedChordsOverUnsupportedCell===0};
  fs.writeFileSync(path.join(S.ROOT,'results','footprint_r1.json'),JSON.stringify(out,null,1)+'\n');
  const show=(n,p)=>{console.log(`${n}: segments ${p.segments} (multi-edge ${p.segmentsReplacingMoreThanOneEdge}); break footprint ${p.breakingFootprintCondition} (${p.breakingPctOfSegments}% of segments, ${p.breakingPctOfMultiEdge}% of multi-edge); cross unsupported block ${p.crossingUnsupportedBlock}; record differs ${p.footprintClosedRecordDiffers} (lower ${p.lowerSupport}, +prov ${p.addedProvenanceType}, +channel ${p.addedChannel}; median M drop ${p.medianDropInMeasuredSupport}); cell-based ${p.cellBasedChordsOverUnsupportedCell}`);
    for(const t of THR){const q=p.query[t];console.log(`   t=${t}: accepted then rejected ${q.acceptedThenRejectedM} m (${q.acceptedThenRejectedPerKm} m/km); retention ${q.retentionCompleteSourcePct} -> ${q.retentionFootprintClosedPct}`);}
    if(p.operators)console.log('   operators',JSON.stringify(p.operators));};
  for(const [n,s] of Object.entries(out.sets)){if(s.perSite&&n==='fourCrops')for(const x of s.perSite)show('  '+x.site,x);show(n,s.pooled);}
  console.log(JSON.stringify(out.checks),out.sets.sample?`sample crops breaking ${out.sets.sample.cropsBreaking}, record differs in ${out.sets.sample.cropsWhereRecordDiffers}`:'');
  console.log('fixture',JSON.stringify(out.fixture));
  if(!out.checks.operatorsMeetTheirOwnCondition||!out.checks.fixtureDetectedAndSplit)process.exitCode=1;
}
module.exports={meet2,differs,linesOf,chainLinesOf};
if(require.main===module)main();
