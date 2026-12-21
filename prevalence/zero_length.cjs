#!/usr/bin/env node
'use strict';
/**
 * Output segments of zero length (rules: docs/RULES_ADDITIONAL_TESTS.md, D30).
 * Usage: node prevalence/zero_length.cjs
 * At a one-cell tolerance DP reduces a small closed line to its first vertex: one output segment of
 * zero length that carries a record for the whole line. The published rates count these segments.
 * Every measure is computed three times: for all output segments (the published values, which must
 * be reproduced), for segments of positive length only, and for segments of zero length only.
 * Lengths are those of the source edges a segment replaces.
 * Addition to D30: the same three counts for the whole-line audit of Table 2, read from the detail
 * file the audit writes (a closed line with two retained vertices is one span of zero length).
 * Output: results/zero_length_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('../ablation/second_set.cjs');
const {A}=S;
const {typedMeet}=require('../js-study/reference/compiled/typedEvidenceOperators.js');
const MIN_SEGMENTS=20,THR=[66,33],SUBSETS=['all','positive','zero'];

/** EC-DP record from the independent reference meet (as prevalence/parameter_sensitivity.cjs). */
function meetRecord(edges){
  const m=typedMeet(edges.map(e=>{const support={},app={};
    for(const [ch,k] of [['raw-measured-support','M'],['geometric-interpolation-support','I']]){if(e.typed[k]!=null){support[ch]=e.typed[k]/100;app[ch]={applicable:true};}else app[ch]={applicable:false};}
    return {provenance:[...S.provSet(e)].map(p=>p==='M'?'measured':'interpolated'),support,applicability:app};}));
  const v=ch=>m.support[ch]==null?null:m.support[ch]*100;
  return {M:v('raw-measured-support'),I:v('geometric-interpolation-support'),prov:new Set(m.provenance.map(p=>p==='measured'?'M':'I'))};
}
const emptyQ=()=>({scored:0,qualifying:0,ep:{ca:0,fa:0,wr:0},ec:{ca:0,fa:0,wr:0}});
const emptyAcc=()=>({segments:0,promoted:0,provLoss:0,ecPromoted:0,q:Object.fromEntries(THR.map(t=>[t,emptyQ()]))});

/** One crop: an accumulator per subset. */
function scoreCrop(spec){
  const R=S.tryRuns(spec),out=Object.fromEntries(SUBSETS.map(k=>[k,emptyAcc()]));
  out.lines=0;out.closedLines=0;
  if(!R)return out;
  for(const run of R.runs){
    const v=run.vertices,n=v.length,keep=A.dpIndices(v,R.tol);
    out.lines++;if(v[0].x===v[n-1].x&&v[0].y===v[n-1].y)out.closedLines++;
    for(let j=0;j<keep.length-1;j++){
      const a=keep[j],b=keep[j+1],arc=run.edges.slice(a,b),ep=S.recordOf([run.edges[a],run.edges[b-1]]),ec=S.recordOf(arc),ref=meetRecord(arc);
      for(const ch of ['M','I'])if((ec[ch]==null)!==(ref[ch]==null)||(ec[ch]!=null&&Math.abs(ec[ch]-ref[ch])>1e-9))throw Error(`${spec.id}: complete-source minimum differs from the reference meet`);
      const zero=v[a].x===v[b].x&&v[a].y===v[b].y,sets=[out.all,zero?out.zero:out.positive];
      const prom=S.promotedOver(ep,ec),loss=A.misses(ep.prov,ec.prov),ecProm=S.promotedOver(ref,ec);
      for(const s of sets){s.segments++;if(prom)s.promoted++;if(loss)s.provLoss++;if(ecProm)s.ecPromoted++;}
      for(const t of THR){
        const pEp=S.passes(ep,t),pEc=S.passes(ref,t);
        for(let k=a;k<b;k++){
          const len=S.edgeLen(run,k),ok=S.passes(S.recordOf([run.edges[k]]),t);
          for(const s of sets){const q=s.q[t];q.scored+=len;if(ok)q.qualifying+=len;
            for(const [m,p] of [['ep',pEp],['ec',pEc]]){if(p)q[m][ok?'ca':'fa']+=len;else if(ok)q[m].wr+=len;}}
        }
      }
    }
  }
  return out;
}

const sum=(set,f)=>set.reduce((s,c)=>s+f(c),0);
function queryOf(crops,t){
  const q=c=>c.q[t],scored=sum(crops,c=>q(c).scored),qual=sum(crops,c=>q(c).qualifying);
  const fa=set=>{const d=sum(set,c=>q(c).scored);return d?1000*sum(set,c=>q(c).ep.fa)/d:null;};
  const ret=(set,m)=>{const d=sum(set,c=>q(c).qualifying);return d?100*sum(set,c=>q(c)[m].ca)/d:null;};
  return {scoredKm:S.round(scored/1000,3),qualifyingKm:S.round(qual/1000,3),
    cropsWithQualifyingLength:crops.filter(c=>q(c).qualifying>0).length,cropsWithFalseAcceptance:crops.filter(c=>q(c).ep.fa>0).length,
    endpointFalseAcceptM:S.round(sum(crops,c=>q(c).ep.fa)),endpointFalseAcceptPerKm:S.round(fa(crops)),endpointFalseAccept95:S.bootstrap(crops,fa),
    endpointRetentionPct:S.round(ret(crops,'ep')),endpointRetention95:S.bootstrap(crops,set=>ret(set,'ep')),
    ecdpRetentionPct:S.round(ret(crops,'ec')),ecdpRetention95:S.bootstrap(crops,set=>ret(set,'ec')),
    ecdpFalseAcceptM:S.round(sum(crops,c=>q(c).ec.fa),6)};
}
/** Sample summary of one subset (crops: that subset's accumulator per crop). */
function summarise(crops){
  const rated=c=>c.segments>=MIN_SEGMENTS,rate=c=>100*c.promoted/c.segments;
  const med=set=>{const v=set.filter(rated).map(rate);return v.length?S.quant(v,.5):null;};
  const r=crops.filter(rated).map(rate),segments=sum(crops,c=>c.segments),promoted=sum(crops,c=>c.promoted),loss=sum(crops,c=>c.provLoss);
  return {cropsWithASegment:crops.filter(c=>c.segments>0).length,cropsWithPromotion:crops.filter(c=>c.promoted>0).length,
    cropsWithAtLeast20Segments:r.length,medianPct:S.round(S.quant(r,.5),1),q1Pct:S.round(S.quant(r,.25),1),q3Pct:S.round(S.quant(r,.75),1),median95:S.bootstrap(crops,med,{digits:1}),
    segments,promoted,pooledPromotionPct:segments?S.round(100*promoted/segments,1):null,provenanceLoss:loss,pooledProvenanceLossPct:segments?S.round(100*loss/segments,1):null,
    ecdpPromotions:sum(crops,c=>c.ecPromoted),query:Object.fromEntries(THR.map(t=>[t,queryOf(crops,t)]))};
}
const siteRow=c=>({segments:c.segments,promoted:c.promoted,promotedPct:c.segments?S.round(100*c.promoted/c.segments,1):null,provenanceLoss:c.provLoss,
  provenanceLossPct:c.segments?S.round(100*c.provLoss/c.segments,1):null,ecdpPromotions:c.ecPromoted});

const out={driver:'output segments of zero length',rules:'docs/RULES_ADDITIONAL_TESTS.md, D30',
  bootstrap:{replicates:2000,generator:'xorshift32',seed:20261220,unit:'whole crops'},minimumSegmentsForACropRate:MIN_SEGMENTS,sets:{}};

// four crops
const four=A.DATASETS.map(spec=>({site:spec.label||spec.id,s:scoreCrop(spec)}));
const pool=k=>four.reduce((p,x)=>{const c=x.s[k];p.segments+=c.segments;p.promoted+=c.promoted;p.provLoss+=c.provLoss;p.ecPromoted+=c.ecPromoted;return p;},emptyAcc());
out.sets.fourCrops={lines:sum(four,x=>x.s.lines),closedLines:sum(four,x=>x.s.closedLines),
  perSite:four.map(x=>({site:x.site,...Object.fromEntries(SUBSETS.map(k=>[k,siteRow(x.s[k])]))})),
  pooled:Object.fromEntries(SUBSETS.map(k=>[k,siteRow(pool(k))]))};

// sample
const specs=S.sampleSpecs();
if(specs){
  const crops=specs.map(scoreCrop);
  out.sets.sample={crops:crops.length,lines:sum(crops,c=>c.lines),closedLines:sum(crops,c=>c.closedLines),
    ...Object.fromEntries(SUBSETS.map(k=>[k,summarise(crops.map(c=>c[k]))]))};
}

// whole-line audit of Table 2 (addition to D30), from the audit's own detail file
const audit=JSON.parse(fs.readFileSync(path.join(S.ROOT,'real-data-audit','results','table6_full.json'),'utf8'));
const share=(a,b)=>b?S.round(100*a/b,1):null;
out.sets.wholeLineAudit={source:'real-data-audit/results/table6_full.json',sites:audit.datasets.map(d=>{
  const row={site:d.dataset};
  for(const [name,key] of [['oneCell','one_cell_raw'],['twoCell','two_cell_raw']]){
    const raw=d[key],acc={all:{spans:0,promoted:0},positive:{spans:0,promoted:0},zero:{spans:0,promoted:0}};
    let closedLines=0;
    for(const p of raw.perPolyline){
      const spans=p.retainedVertices-1,zero=p.closed&&p.retainedVertices===2;if(p.closed)closedLines++;
      for(const k of ['all',zero?'zero':'positive']){acc[k].spans+=spans;acc[k].promoted+=p.promotions;}
    }
    row[name]={lines:raw.perPolyline.length,closedLines,auditSpans:raw.retainedSpans,auditPromotions:raw.promotions,
      ...Object.fromEntries(SUBSETS.map(k=>[k,{spans:acc[k].spans,promoted:acc[k].promoted,promotedPct:share(acc[k].promoted,acc[k].spans)}]))};
  }
  return row;})};

const f=out.sets.fourCrops.pooled,s=out.sets.sample;
out.checks={
  fourCropsReproduceTheComparison:f.all.segments===494&&f.all.promoted===51&&f.all.provenanceLoss===14,
  fourCropsCountsAddUp:f.positive.segments+f.zero.segments===f.all.segments&&f.zero.segments===59,
  ecdpNoPromotionFourCrops:SUBSETS.every(k=>f[k].ecdpPromotions===0),
};
if(s){
  const q=s.all.query[66];
  out.checks.sampleReproducesD4D5=s.all.cropsWithPromotion===59&&s.all.cropsWithAtLeast20Segments===56&&s.all.medianPct===20.6&&s.all.q1Pct===13.5&&s.all.q3Pct===33.1
    &&s.all.segments===14058&&s.all.promoted===3935&&q.endpointFalseAcceptPerKm===20.94&&q.endpointRetentionPct===65.12&&q.ecdpRetentionPct===44.61;
  out.checks.sampleCountsAddUp=s.positive.segments+s.zero.segments===s.all.segments&&s.zero.segments===850;
  out.checks.ecdpNoPromotionNoFalseAcceptanceSample=SUBSETS.every(k=>s[k].ecdpPromotions===0&&THR.every(t=>s[k].query[t].ecdpFalseAcceptM===0));
}
const W=out.sets.wholeLineAudit.sites,tols=['oneCell','twoCell'];
out.checks.auditTotalsReproduced=W.every(r=>tols.every(k=>r[k].all.spans===r[k].auditSpans&&r[k].all.promoted===r[k].auditPromotions));
out.checks.auditCountsAddUp=W.every(r=>tols.every(k=>r[k].positive.spans+r[k].zero.spans===r[k].all.spans&&r[k].positive.promoted+r[k].zero.promoted===r[k].all.promoted));
fs.writeFileSync(path.join(S.ROOT,'results','zero_length_r1.json'),JSON.stringify(out,null,1)+'\n');

console.log(`four crops: ${out.sets.fourCrops.lines} lines, ${out.sets.fourCrops.closedLines} closed`);
for(const k of SUBSETS){const c=f[k];console.log(`  ${k.padEnd(8)} segments ${c.segments}, promoted ${c.promoted} (${c.promotedPct}%), provenance loss ${c.provenanceLoss} (${c.provenanceLossPct}%), EC-DP promotions ${c.ecdpPromotions}`);}
for(const x of out.sets.fourCrops.perSite)console.log(`  ${x.site}: `+SUBSETS.map(k=>`${k} ${x[k].promoted}/${x[k].segments} (${x[k].promotedPct}%)`).join('; '));
if(s){
  console.log(`sample: ${s.crops} crops, ${s.lines} lines, ${s.closedLines} closed`);
  for(const k of SUBSETS){const c=s[k],q=c.query[66],q3=c.query[33];
    console.log(`  ${k.padEnd(8)} segments ${c.segments}; crops with promotion ${c.cropsWithPromotion}/${c.cropsWithASegment}; crops with >= 20 segments ${c.cropsWithAtLeast20Segments}; median ${c.medianPct}% [${c.median95.lo}, ${c.median95.hi}], quartiles ${c.q1Pct}-${c.q3Pct}; pooled ${c.promoted} (${c.pooledPromotionPct}%), provenance loss ${c.provenanceLoss} (${c.pooledProvenanceLossPct}%)`);
    console.log(`           t=66: FA ${q.endpointFalseAcceptPerKm} m/km [${q.endpointFalseAccept95.lo}, ${q.endpointFalseAccept95.hi}] in ${q.cropsWithFalseAcceptance}/${q.cropsWithQualifyingLength} crops; retention ${q.endpointRetentionPct} / ${q.ecdpRetentionPct}; scored ${q.scoredKm} km, qualifying ${q.qualifyingKm} km`);
    console.log(`           t=33: FA ${q3.endpointFalseAcceptPerKm} m/km in ${q3.cropsWithFalseAcceptance}/${q3.cropsWithQualifyingLength} crops; retention ${q3.endpointRetentionPct} / ${q3.ecdpRetentionPct}`);}
}
console.log('whole-line audit of Table 2:');
for(const r of W)for(const k of tols){const x=r[k];
  console.log(`  ${r.site} (${k}): ${x.lines} lines, ${x.closedLines} closed; `+SUBSETS.map(q=>`${q} ${x[q].promoted}/${x[q].spans} (${x[q].promotedPct}%)`).join('; '));}
console.log(JSON.stringify(out.checks));
if(Object.values(out.checks).some(v=>!v))process.exitCode=1;
