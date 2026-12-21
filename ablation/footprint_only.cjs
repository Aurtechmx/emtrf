#!/usr/bin/env node
'use strict';
/**
 * A record taken from the cells under the output line (rules: docs/RULES_ADDITIONAL_TESTS.md, D29).
 * Usage: node ablation/footprint_only.cjs
 * The footprint-only record of an output segment is the meet of the records of the blocks whose
 * interior the segment crosses; it uses no source map. It is compared with the complete-source
 * record, which the known map gives, on the DP output and on the conforming output of the chain of
 * D21 (Chaikin smoothing, then DP). A segment that crosses an unsupported block, or no block
 * interior, has no footprint-only record: it is counted and left out of the comparison.
 * Output: results/footprint_only_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('./second_set.cjs');
const F=require('./footprint.cjs');
const {A}=S;
const THR=[66,33];
const D22={fourCrops:8,sample:359,fourCropsChain:10,sampleChain:366};

function emptyAcc(){return {lines:0,segments:0,compared:0,noBlockInterior:0,overUnsupported:0,lacksSourceBlock:0,identical:0,promotion:0,provenanceLoss:0,
  channelMissing:0,lowerSupport:0,added:0,closedDiffers:0,query:Object.fromEntries(THR.map(t=>[t,{scored:0,qualifying:0,accepted:0,ca:0,fa:0}]))};}

/** line: {vertices, edges (records with typed, provenance), blocks: per edge the Set of its source blocks}. */
function scoreLine(R,line,acc){
  const own=line.edges.map(e=>S.recordOf([e])),len=line.edges.map((_,k)=>S.edgeLen(line,k));
  const keep=A.dpIndices(line.vertices,R.tol);
  acc.lines++;
  for(let j=0;j<keep.length-1;j++){
    const a=keep[j],b=keep[j+1],cs=S.recordOf(line.edges.slice(a,b));
    const under=S.footprint(R.grid,line.vertices[a],line.vertices[b]),recs=under.map(x=>S.blockRecord(R.dtm,R.grid,x));
    acc.segments++;
    let fo=null;
    if(!under.length)acc.noBlockInterior++;
    else if(recs.some(r=>r==null))acc.overUnsupported++;
    else{
      fo=recs.reduce(F.meet2);acc.compared++;
      const set=new Set(under);let lacks=false;
      for(let k=a;k<b&&!lacks;k++)for(const x of line.blocks[k])if(!set.has(x)){lacks=true;break;}
      if(lacks)acc.lacksSourceBlock++;
      const higher=(cs.M!=null&&fo.M!=null&&fo.M>cs.M)||(cs.I!=null&&fo.I!=null&&fo.I>cs.I);
      const lower=(cs.M!=null&&fo.M!=null&&fo.M<cs.M)||(cs.I!=null&&fo.I!=null&&fo.I<cs.I);
      const provMissing=[...cs.prov].some(t=>!fo.prov.has(t));
      const channelMissing=(cs.M!=null&&fo.M==null)||(cs.I!=null&&fo.I==null);
      const added=[...fo.prov].some(t=>!cs.prov.has(t))||(cs.M==null&&fo.M!=null)||(cs.I==null&&fo.I!=null);
      if(higher)acc.promotion++;if(lower)acc.lowerSupport++;if(provMissing)acc.provenanceLoss++;if(channelMissing)acc.channelMissing++;if(added)acc.added++;
      if(!higher&&!lower&&!provMissing&&!channelMissing&&!added)acc.identical++;
      if(F.differs(cs,F.meet2(cs,fo)).any)acc.closedDiffers++;
    }
    for(const t of THR){const q=acc.query[t],pf=fo!=null&&S.passes(fo,t);
      for(let k=a;k<b;k++){const ok=S.passes(own[k],t);q.scored+=len[k];if(ok)q.qualifying+=len[k];if(pf){q.accepted+=len[k];if(ok)q.ca+=len[k];else q.fa+=len[k];}}}
  }
}
function finish(acc){
  const pct=(x,d)=>d?S.round(100*x/d,2):null,c=acc.compared;
  return {lines:acc.lines,segments:acc.segments,segmentsCompared:c,crossingNoBlockInterior:acc.noBlockInterior,crossingUnsupportedBlock:acc.overUnsupported,
    footprintLacksSourceBlock:acc.lacksSourceBlock,footprintLacksSourceBlockPct:pct(acc.lacksSourceBlock,c),
    identical:acc.identical,identicalPct:pct(acc.identical,c),
    supportPromotion:acc.promotion,supportPromotionPct:pct(acc.promotion,c),
    provenanceLoss:acc.provenanceLoss,provenanceLossPct:pct(acc.provenanceLoss,c),
    channelMissing:acc.channelMissing,channelMissingPct:pct(acc.channelMissing,c),
    lowerSupport:acc.lowerSupport,lowerSupportPct:pct(acc.lowerSupport,c),
    addedTypeOrChannel:acc.added,addedTypeOrChannelPct:pct(acc.added,c),
    meetWithCompleteSourceDiffers:acc.closedDiffers,
    query:Object.fromEntries(THR.map(t=>{const q=acc.query[t];return [t,{scoredKm:S.round(q.scored/1000,3),qualifyingKm:S.round(q.qualifying/1000,3),acceptedKm:S.round(q.accepted/1000,3),
      falseAcceptM:S.round(q.fa,2),falseAcceptPerKm:S.round(1000*q.fa/q.scored,2),retentionPct:pct(q.ca,q.qualifying)}];}))};
}
function runSites(specs,builder){
  const per=[],pool=emptyAcc();
  for(const spec of specs){const R=S.tryRuns(spec);if(!R)continue;const a=emptyAcc();
    for(const line of builder(R)){scoreLine(R,line,a);scoreLine(R,line,pool);}
    per.push({site:spec.label||spec.id,...finish(a)});}
  return {perSite:per,pooled:finish(pool)};
}

const out={driver:'a record taken from the cells under the output line',rules:'docs/RULES_ADDITIONAL_TESTS.md, D29',sets:{}};
out.sets.fourCrops=runSites(A.DATASETS,F.linesOf);
out.sets.fourCropsChain=runSites(A.DATASETS,F.chainLinesOf);
const specs=S.sampleSpecs();
if(specs){
  const withAny=(r,k)=>r.perSite.filter(s=>s[k]>0).length;
  for(const [name,builder] of [['sample',F.linesOf],['sampleChain',F.chainLinesOf]]){const r=runSites(specs,builder);
    out.sets[name]={crops:r.perSite.length,pooled:r.pooled,cropsWithPromotion:withAny(r,'supportPromotion'),cropsWithProvenanceLoss:withAny(r,'provenanceLoss')};}
}
out.checks={reproducesD22:Object.entries(D22).filter(([k])=>out.sets[k]).every(([k,n])=>out.sets[k].pooled.meetWithCompleteSourceDiffers===n)};
fs.writeFileSync(path.join(S.ROOT,'results','footprint_only_r1.json'),JSON.stringify(out,null,1)+'\n');
for(const [n,s] of Object.entries(out.sets)){const p=s.pooled;
  console.log(`${n}: segments ${p.segments}, compared ${p.segmentsCompared} (no block interior ${p.crossingNoBlockInterior}, unsupported block ${p.crossingUnsupportedBlock}); footprint lacks a source block ${p.footprintLacksSourceBlock} (${p.footprintLacksSourceBlockPct}%); identical ${p.identical} (${p.identicalPct}%); promotion ${p.supportPromotion} (${p.supportPromotionPct}%); provenance loss ${p.provenanceLoss} (${p.provenanceLossPct}%); channel missing ${p.channelMissing}; lower ${p.lowerSupport} (${p.lowerSupportPct}%); added ${p.addedTypeOrChannel} (${p.addedTypeOrChannelPct}%); meet differs ${p.meetWithCompleteSourceDiffers}`);
  for(const t of THR){const q=p.query[t];console.log(`   t=${t}: false acceptance ${q.falseAcceptM} m (${q.falseAcceptPerKm} m/km); retention ${q.retentionPct}%`);}}
console.log(JSON.stringify(out.checks));
if(!out.checks.reproducesD22)process.exitCode=1;
