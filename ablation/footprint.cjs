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
 * Extension (amendment to D22 and D29): a chord along a line through cell centres, or a segment of zero
 * length, crosses no block interior; the cells under it are tested against the cells of its source blocks.
 * Operators U' and S' are U and S with the extended tests. Every value of the original definitions is
 * written as before; the extension is written under "extended".
 * Output: results/footprint_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('./second_set.cjs');
const {A}=S;
const THR=[66,33];
/** Chords along a grid line and segments of zero length per set, fixed in the correction to the amendment before this code was written. */
const KNOWN={fourCrops:[67,59],sample:[1035,850],fourCropsChain:[8,65],sampleChain:[299,931]};
/** Counts of D22 under its original definitions, as published before the amendment: segments, segments breaking the
 *  footprint condition, segments whose footprint-closed record differs. They must be reproduced unchanged. */
const ORIGINAL={fourCrops:[494,181,8],sample:[14058,5680,359],fourCropsChain:[484,210,10],sampleChain:[13572,5933,366]};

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
/** Extension: the cells under a chord along a grid line, or under a segment of zero length, against the cells of its source
 *  blocks. off: records of the supported cells that are not covered; uncovered: a cell is not covered (the segment then
 *  breaks the extended condition); unsupported: a cell has no supported elevation. */
function underChord(R,line,a,b,sourceBlocks){
  const u=S.underLine(R.grid,line.vertices[a],line.vertices[b]);
  if(!u)return {kind:null,off:[],unsupported:false,uncovered:false,breaks:false};
  const cols=R.grid.cols,src=new Set();
  for(const blk of sourceBlocks){const c=blk%cols;for(const i of S.blockIds(R.grid,(blk-c)/cols,c))src.add(i);}
  const off=[];let unsupported=false,uncovered=false;
  for(const i of u.cells){const rec=S.cellRecord(R.dtm,i),cov=src.has(i);if(!cov)uncovered=true;if(rec==null)unsupported=true;else if(!cov)off.push(rec);}
  return {kind:u.kind,off,unsupported,uncovered,breaks:uncovered};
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
  variants:Object.fromEntries(['DP','U','S',"U'","S'"].map(k=>[k,{retainedVertices:0,segments:0,stillBreaking:0,singleEdgeBreaking:0,query:Object.fromEntries(THR.map(t=>[t,{qualifying:0,ca:0}]))}])),
  ext:{line:kindAcc(),zero:kindAcc(),breaks:0,unsupported:0,recordDiffers:0,lowerSupport:0,addedProvenance:0,addedChannel:0,query:Object.fromEntries(THR.map(t=>[t,{acceptedThenRejected:0,fxCa:0}]))}};}
function kindAcc(){return {segments:0,multiEdge:0,uncovered:0,unsupported:0,recordDiffers:0,lowerSupport:0,addedProvenance:0,addedChannel:0};}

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
    // extension: the cells under a chord along a grid line or a segment of zero length
    const ex=underChord(R,line,a,b,srcBlocks(a,b)),E=acc.ext;let fx=fc;for(const r of ex.off)fx=meet2(fx,r);
    const dx=differs(cs,fx);
    if(ex.kind){const K=E[ex.kind];K.segments++;if(b-a>1)K.multiEdge++;if(ex.uncovered)K.uncovered++;if(ex.unsupported)K.unsupported++;
      if(dx.any)K.recordDiffers++;if(dx.lower)K.lowerSupport++;if(dx.prov)K.addedProvenance++;if(dx.channel)K.addedChannel++;}
    if(fp.breaks||ex.breaks)E.breaks++;if(fp.unsupported||ex.unsupported)E.unsupported++;
    if(dx.any)E.recordDiffers++;if(dx.lower)E.lowerSupport++;if(dx.prov)E.addedProvenance++;if(dx.channel)E.addedChannel++;
    for(const t of THR){const q=acc.query[t],pc=S.passes(cs,t),pf=!fp.unsupported&&S.passes(fc,t),pfx=!fp.unsupported&&!ex.unsupported&&S.passes(fx,t),qe=E.query[t];
      for(let k=a;k<b;k++){const ok=S.passes(own[k],t);q.scored+=len[k];if(ok)q.qualifying+=len[k];if(pc){q.csAccepted+=len[k];if(ok)q.csCa+=len[k];if(!pf)q.acceptedThenRejected+=len[k];if(!pfx)qe.acceptedThenRejected+=len[k];}if(pf&&ok)q.fcCa+=len[k];if(pfx&&ok)qe.fxCa+=len[k];}}
  }
  if(!withVariants)return;
  const tests={DP:null,U:(a,b)=>chordFootprint(R,line,a,b,srcBlocks(a,b)).unsupported,S:(a,b)=>chordFootprint(R,line,a,b,srcBlocks(a,b)).breaks,
    "U'":(a,b)=>chordFootprint(R,line,a,b,srcBlocks(a,b)).unsupported||underChord(R,line,a,b,srcBlocks(a,b)).unsupported,
    "S'":(a,b)=>chordFootprint(R,line,a,b,srcBlocks(a,b)).breaks||underChord(R,line,a,b,srcBlocks(a,b)).breaks};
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
  const op=names=>Object.fromEntries(names.map(k=>{const v=acc.variants[k];return [k,{retainedVertices:v.retainedVertices,segments:v.segments,multiEdgeSegmentsStillBreakingOwnCondition:v.stillBreaking,singleSourceEdgesBreakingIt:v.singleEdgeBreaking,
    retention66Pct:pct(v.query[66].ca,v.query[66].qualifying),retention33Pct:pct(v.query[33].ca,v.query[33].qualifying)}];}));
  if(withVariants)o.operators=op(['DP','U','S']);
  const E=acc.ext,kind=K=>({segments:K.segments,replacingMoreThanOneEdge:K.multiEdge,withCellNotCovered:K.uncovered,withUnsupportedCell:K.unsupported,
    extendedClosedRecordDiffers:K.recordDiffers,lowerSupport:K.lowerSupport,addedProvenanceType:K.addedProvenance,addedChannel:K.addedChannel});
  o.extended={chordsAlongGridLine:kind(E.line),segmentsOfZeroLength:kind(E.zero),
    breakingExtendedCondition:E.breaks,breakingExtendedPctOfSegments:pct(E.breaks,acc.segments),crossingUnsupportedBlockOrCell:E.unsupported,
    extendedClosedRecordDiffers:E.recordDiffers,differsPctOfSegments:pct(E.recordDiffers,acc.segments),lowerSupport:E.lowerSupport,addedProvenanceType:E.addedProvenance,addedChannel:E.addedChannel,
    query:Object.fromEntries(THR.map(t=>{const q=acc.query[t],qe=E.query[t];return [t,{acceptedThenRejectedM:S.round(qe.acceptedThenRejected,2),acceptedThenRejectedPerKm:S.round(1000*qe.acceptedThenRejected/q.scored,2),
      retentionExtendedClosedPct:pct(qe.fxCa,q.qualifying)}];}))};
  if(withVariants)o.extended.operators=op(["U'","S'"]);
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
    cropsWhereRecordDiffers:a.perSite.filter(s=>s.footprintClosedRecordDiffers>0).length,
    cropsBreakingExtended:a.perSite.filter(s=>s.extended.breakingExtendedCondition>0).length,cropsWhereExtendedRecordDiffers:a.perSite.filter(s=>s.extended.extendedClosedRecordDiffers>0).length,
    cropsWithChordAlongGridLine:a.perSite.filter(s=>s.extended.chordsAlongGridLine.segments>0).length,cropsWithSegmentOfZeroLength:a.perSite.filter(s=>s.extended.segmentsOfZeroLength.segments>0).length};
    out.sets.sampleChain={crops:b.perSite.length,pooled:b.pooled};}
  out.amendment='docs/RULES_ADDITIONAL_TESTS.md, amendment to D22 and D29 (chords along a grid line; segments of zero length), written under "extended"';
  const ops=Object.values(out.sets).filter(s=>s.pooled.operators).map(s=>s.pooled.operators);
  out.fixture=fixture();
  out.checks={operatorsMeetTheirOwnCondition:ops.every(o=>o.U.multiEdgeSegmentsStillBreakingOwnCondition===0&&o.S.multiEdgeSegmentsStillBreakingOwnCondition===0),
    fixtureDetectedAndSplit:out.fixture.dpSegmentsOverUnsupportedBlock===1&&out.fixture.uSegmentsOverUnsupportedBlock===0&&out.fixture.uSegments===2&&out.fixture.sSegmentsBreaking===0,
    publishedCellBasedCountReproduced:out.sets.fourCrops.pooled.cellBasedChordsOverUnsupportedCell===0,
    extendedOperatorsMeetTheirOwnCondition:Object.values(out.sets).filter(s=>s.pooled.extended.operators).every(s=>{const o=s.pooled.extended.operators;return o["U'"].multiEdgeSegmentsStillBreakingOwnCondition===0&&o["S'"].multiEdgeSegmentsStillBreakingOwnCondition===0;}),
    gridLineAndZeroLengthCountsAsFixed:Object.entries(KNOWN).every(([n,[l,z]])=>!out.sets[n]||(out.sets[n].pooled.extended.chordsAlongGridLine.segments===l&&out.sets[n].pooled.extended.segmentsOfZeroLength.segments===z)),
    originalCountsReproduced:Object.entries(ORIGINAL).every(([n,[s,b,d]])=>{if(!out.sets[n])return true;const p=out.sets[n].pooled;
      return p.segments===s&&p.breakingFootprintCondition===b&&p.footprintClosedRecordDiffers===d&&p.crossingUnsupportedBlock===0&&p.cellBasedChordsOverUnsupportedCell===0;})};
  fs.writeFileSync(path.join(S.ROOT,'results','footprint_r1.json'),JSON.stringify(out,null,1)+'\n');
  const show=(n,p)=>{console.log(`${n}: segments ${p.segments} (multi-edge ${p.segmentsReplacingMoreThanOneEdge}); break footprint ${p.breakingFootprintCondition} (${p.breakingPctOfSegments}% of segments, ${p.breakingPctOfMultiEdge}% of multi-edge); cross unsupported block ${p.crossingUnsupportedBlock}; record differs ${p.footprintClosedRecordDiffers} (lower ${p.lowerSupport}, +prov ${p.addedProvenanceType}, +channel ${p.addedChannel}; median M drop ${p.medianDropInMeasuredSupport}); cell-based ${p.cellBasedChordsOverUnsupportedCell}`);
    for(const t of THR){const q=p.query[t];console.log(`   t=${t}: accepted then rejected ${q.acceptedThenRejectedM} m (${q.acceptedThenRejectedPerKm} m/km); retention ${q.retentionCompleteSourcePct} -> ${q.retentionFootprintClosedPct}`);}
    if(p.operators)console.log('   operators',JSON.stringify(p.operators));
    const e=p.extended;console.log(`   extended: along a grid line ${JSON.stringify(e.chordsAlongGridLine)}; zero length ${JSON.stringify(e.segmentsOfZeroLength)}`);
    console.log(`   extended: break ${e.breakingExtendedCondition} (${e.breakingExtendedPctOfSegments}%); unsupported ${e.crossingUnsupportedBlockOrCell}; record differs ${e.extendedClosedRecordDiffers} (${e.differsPctOfSegments}%; lower ${e.lowerSupport}, +prov ${e.addedProvenanceType}, +channel ${e.addedChannel}); t=66 ${JSON.stringify(e.query[66])}; t=33 ${JSON.stringify(e.query[33])}`);
    if(e.operators)console.log('   extended operators',JSON.stringify(e.operators));};
  for(const [n,s] of Object.entries(out.sets)){if(s.perSite&&n==='fourCrops')for(const x of s.perSite)show('  '+x.site,x);show(n,s.pooled);}
  console.log(JSON.stringify(out.checks),out.sets.sample?`sample crops breaking ${out.sets.sample.cropsBreaking}, record differs in ${out.sets.sample.cropsWhereRecordDiffers}`:'');
  console.log('fixture',JSON.stringify(out.fixture));
  if(Object.values(out.checks).some(v=>!v))process.exitCode=1;
}
module.exports={meet2,differs,linesOf,chainLinesOf,underChord,KNOWN};
if(require.main===module)main();
