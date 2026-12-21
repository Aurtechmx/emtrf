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
 * Extension (amendment to D22 and D29): a chord along a line through cell centres, or a segment of
 * zero length, crosses no block interior and takes the meet of the records of the cells under it.
 * Every value of the original definition is written as before; the extension is written under
 * "extended".
 * Output: results/footprint_only_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('./second_set.cjs');
const F=require('./footprint.cjs');
const {A}=S;
const THR=[66,33];
const D22={fourCrops:8,sample:359,fourCropsChain:10,sampleChain:366};

const cmpAcc=()=>({segments:0,noRecord:0,compared:0,identical:0,promotion:0,provenanceLoss:0,channelMissing:0,lowerSupport:0,added:0});
function emptyAcc(){return {lines:0,segments:0,compared:0,noBlockInterior:0,overUnsupported:0,lacksSourceBlock:0,identical:0,promotion:0,provenanceLoss:0,
  channelMissing:0,lowerSupport:0,added:0,closedDiffers:0,query:Object.fromEntries(THR.map(t=>[t,{scored:0,qualifying:0,accepted:0,ca:0,fa:0}])),
  ext:{line:cmpAcc(),zero:cmpAcc(),all:cmpAcc(),query:Object.fromEntries(THR.map(t=>[t,{accepted:0,ca:0,fa:0}]))}};}
/** A record against the complete-source record cs. */
function compare(cs,fo){
  const higher=(cs.M!=null&&fo.M!=null&&fo.M>cs.M)||(cs.I!=null&&fo.I!=null&&fo.I>cs.I);
  const lower=(cs.M!=null&&fo.M!=null&&fo.M<cs.M)||(cs.I!=null&&fo.I!=null&&fo.I<cs.I);
  const provMissing=[...cs.prov].some(t=>!fo.prov.has(t));
  const channelMissing=(cs.M!=null&&fo.M==null)||(cs.I!=null&&fo.I==null);
  const added=[...fo.prov].some(t=>!cs.prov.has(t))||(cs.M==null&&fo.M!=null)||(cs.I==null&&fo.I!=null);
  return {higher,lower,provMissing,channelMissing,added};
}
function tally(K,c){K.compared++;if(c.higher)K.promotion++;if(c.lower)K.lowerSupport++;if(c.provMissing)K.provenanceLoss++;if(c.channelMissing)K.channelMissing++;if(c.added)K.added++;
  if(!c.higher&&!c.lower&&!c.provMissing&&!c.channelMissing&&!c.added)K.identical++;}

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
    // extension: a chord along a grid line or a segment of zero length takes the record of the cells under it
    const E=acc.ext;let fx=fo;E.all.segments++;
    if(fo!=null)tally(E.all,compare(cs,fo));
    else{
      const u=under.length?null:S.underLine(R.grid,line.vertices[a],line.vertices[b]),K=u?E[u.kind]:null;
      if(K)K.segments++;
      const recs=u?u.cells.map(i=>S.cellRecord(R.dtm,i)):[];
      if(!u||!recs.length||recs.some(r=>r==null)){E.all.noRecord++;if(K)K.noRecord++;}
      else{fx=recs.reduce(F.meet2);const c=compare(cs,fx);tally(K,c);tally(E.all,c);}
    }
    for(const t of THR){const q=acc.query[t],pf=fo!=null&&S.passes(fo,t),pfx=fx!=null&&S.passes(fx,t),qe=E.query[t];
      for(let k=a;k<b;k++){const ok=S.passes(own[k],t);q.scored+=len[k];if(ok)q.qualifying+=len[k];if(pf){q.accepted+=len[k];if(ok)q.ca+=len[k];else q.fa+=len[k];}
        if(pfx){qe.accepted+=len[k];if(ok)qe.ca+=len[k];else qe.fa+=len[k];}}}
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
      falseAcceptM:S.round(q.fa,2),falseAcceptPerKm:S.round(1000*q.fa/q.scored,2),retentionPct:pct(q.ca,q.qualifying)}];})),
    extended:{chordsAlongGridLine:kind(acc.ext.line),segmentsOfZeroLength:kind(acc.ext.zero),allSegments:kind(acc.ext.all),
      query:Object.fromEntries(THR.map(t=>{const q=acc.query[t],qe=acc.ext.query[t];return [t,{acceptedKm:S.round(qe.accepted/1000,3),falseAcceptM:S.round(qe.fa,2),falseAcceptPerKm:S.round(1000*qe.fa/q.scored,2),retentionPct:pct(qe.ca,q.qualifying)}];}))}};
  function kind(K){const p=x=>pct(x,K.compared);return {segments:K.segments,withoutRecord:K.noRecord,segmentsCompared:K.compared,identical:K.identical,identicalPct:p(K.identical),
    supportPromotion:K.promotion,supportPromotionPct:p(K.promotion),provenanceLoss:K.provenanceLoss,provenanceLossPct:p(K.provenanceLoss),channelMissing:K.channelMissing,channelMissingPct:p(K.channelMissing),
    lowerSupport:K.lowerSupport,lowerSupportPct:p(K.lowerSupport),addedTypeOrChannel:K.added,addedTypeOrChannelPct:p(K.added)};}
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
    out.sets[name]={crops:r.perSite.length,pooled:r.pooled,cropsWithPromotion:withAny(r,'supportPromotion'),cropsWithProvenanceLoss:withAny(r,'provenanceLoss'),
      cropsWithPromotionExtended:r.perSite.filter(s=>s.extended.allSegments.supportPromotion>0).length,cropsWithProvenanceLossExtended:r.perSite.filter(s=>s.extended.allSegments.provenanceLoss>0).length};}
}
out.amendment='docs/RULES_ADDITIONAL_TESTS.md, amendment to D22 and D29 (chords along a grid line; segments of zero length), written under "extended"';
/** Counts of D29 under its original definition, as published before the amendment: segments compared, support
 *  promotion, provenance loss. They must be reproduced unchanged. */
const ORIGINAL={fourCrops:[368,19,6],sample:[12173,696,160],fourCropsChain:[411,20,4],sampleChain:[12342,678,142]};
out.checks={reproducesD22:Object.entries(D22).filter(([k])=>out.sets[k]).every(([k,n])=>out.sets[k].pooled.meetWithCompleteSourceDiffers===n),
  gridLineAndZeroLengthCountsAsFixed:Object.entries(F.KNOWN).filter(([k])=>out.sets[k]).every(([k,[l,z]])=>{const e=out.sets[k].pooled.extended;
    return e.chordsAlongGridLine.segments===l&&e.segmentsOfZeroLength.segments===z&&l+z===out.sets[k].pooled.crossingNoBlockInterior;}),
  extendedCountsAddUp:Object.values(out.sets).every(s=>{const p=s.pooled,e=p.extended;return e.allSegments.segments===p.segments&&e.allSegments.segmentsCompared+e.allSegments.withoutRecord===p.segments
    &&e.allSegments.segmentsCompared===p.segmentsCompared+e.chordsAlongGridLine.segmentsCompared+e.segmentsOfZeroLength.segmentsCompared;}),
  originalCountsReproduced:Object.entries(ORIGINAL).filter(([k])=>out.sets[k]).every(([k,[c,pr,pl]])=>{const p=out.sets[k].pooled;
    return p.segmentsCompared===c&&p.supportPromotion===pr&&p.provenanceLoss===pl&&p.crossingUnsupportedBlock===0;})};
fs.writeFileSync(path.join(S.ROOT,'results','footprint_only_r1.json'),JSON.stringify(out,null,1)+'\n');
for(const [n,s] of Object.entries(out.sets)){const p=s.pooled;
  console.log(`${n}: segments ${p.segments}, compared ${p.segmentsCompared} (no block interior ${p.crossingNoBlockInterior}, unsupported block ${p.crossingUnsupportedBlock}); footprint lacks a source block ${p.footprintLacksSourceBlock} (${p.footprintLacksSourceBlockPct}%); identical ${p.identical} (${p.identicalPct}%); promotion ${p.supportPromotion} (${p.supportPromotionPct}%); provenance loss ${p.provenanceLoss} (${p.provenanceLossPct}%); channel missing ${p.channelMissing}; lower ${p.lowerSupport} (${p.lowerSupportPct}%); added ${p.addedTypeOrChannel} (${p.addedTypeOrChannelPct}%); meet differs ${p.meetWithCompleteSourceDiffers}`);
  for(const t of THR){const q=p.query[t];console.log(`   t=${t}: false acceptance ${q.falseAcceptM} m (${q.falseAcceptPerKm} m/km); retention ${q.retentionPct}%`);}
  const e=p.extended;for(const [k,lab] of [['chordsAlongGridLine','along a grid line'],['segmentsOfZeroLength','zero length'],['allSegments','all segments, extended']]){const x=e[k];
    console.log(`   ${lab}: segments ${x.segments}, without record ${x.withoutRecord}, compared ${x.segmentsCompared}; identical ${x.identical} (${x.identicalPct}%); promotion ${x.supportPromotion} (${x.supportPromotionPct}%); provenance loss ${x.provenanceLoss} (${x.provenanceLossPct}%); channel missing ${x.channelMissing}; lower ${x.lowerSupport} (${x.lowerSupportPct}%); added ${x.addedTypeOrChannel} (${x.addedTypeOrChannelPct}%)`);}
  for(const t of THR){const q=e.query[t];console.log(`   extended t=${t}: false acceptance ${q.falseAcceptM} m (${q.falseAcceptPerKm} m/km); retention ${q.retentionPct}%`);}}
console.log(JSON.stringify(out.checks));
if(Object.values(out.checks).some(v=>!v))process.exitCode=1;
