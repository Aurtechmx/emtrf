#!/usr/bin/env node
'use strict';
/**
 * Sensitivity of the sample results to the parameters of the reference support functions, and the
 * sample under one fixed evidence standard (rules: docs/RULES_ADDITIONAL_TESTS.md, D17 and D18).
 * Usage: node prevalence/parameter_sensitivity.cjs
 * One setting changes at a time; the whole chain is rerun for each (support field, display grades,
 * feature runs, DP, records, query). Output: results/parameter_sensitivity_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('../ablation/second_set.cjs');
const {A}=S;
const {hornSlope}=require('../real-data-audit/dist/src/terrain/ground/terrainDerivatives.js');
const {typedMeet}=require('../js-study/reference/compiled/typedEvidenceOperators.js');
if(!S.sampleSpecs()){console.log('parameter sensitivity: crops not present, skipped');process.exit(0);}
const MIN_SPANS=20;

function medianCount(counts){const m=[];for(const c of counts)if(c>0)m.push(c);if(!m.length)return 0;m.sort((a,b)=>a-b);const k=m.length>>1;return m.length%2?m[k]:(m[k-1]+m[k])/2;}
const clamp01=x=>x<0?0:x>1?1:x;
/** Interpolation support with roughness weight beta, from the grid's distance to data and Horn slope;
 *  measured cells keep the module's value. beta = 0.8 must reproduce the module's field. */
function withBeta(beta){return(dtm,_points,grid)=>{
  const L=grid.cellSizeM,slope=hornSlope(dtm.z,dtm.cols,dtm.rows,L,L,1),out=new Float32Array(dtm.confidence.length);
  for(let i=0;i<out.length;i++){
    if(dtm.coverage[i]===1){const interp=1/(1+dtm.interpDistanceCells[i]),pen=clamp01(slope[i]/1.0)*beta;out[i]=Math.round(100*(interp*(1-pen)));}
    else out[i]=dtm.confidence[i];
  }
  return out;};}

const spacingCell=a=>Math.max(1,Math.ceil(Math.sqrt(100*100/a.groundReturns)-1e-9));
const SETTINGS=[
  {id:'baseline',label:'as published'},
  {id:'nt_half',label:'n_t half the crop median',dtm:r=>({targetCount:0.5*medianCount(r.counts)})},
  {id:'nt_double',label:'n_t twice the crop median',dtm:r=>({targetCount:2*medianCount(r.counts)})},
  {id:'h0',label:'h = 0',dtm:()=>({absoluteHalfCount:0})},
  {id:'h1',label:'h = 1',dtm:()=>({absoluteHalfCount:1})},
  {id:'h6',label:'h = 6',dtm:()=>({absoluteHalfCount:6})},
  {id:'rho05',label:'rho* = 0.5',dtm:()=>({roughnessFullPenaltySlope:0.5})},
  {id:'rho2',label:'rho* = 2.0',dtm:()=>({roughnessFullPenaltySlope:2.0})},
  {id:'beta04',label:'beta = 0.4',confidence:withBeta(0.4)},
  {id:'beta10',label:'beta = 1.0',confidence:withBeta(1.0)},
  {id:'guard',label:'directional guard on (gamma = 0.5 one-sided)',dtm:()=>({extrapolationGuard:{}})},
  {id:'cut2575',label:'cut-offs 25 and 75',cut:[25,75]},
  {id:'cut4060',label:'cut-offs 40 and 60',cut:[40,60]},
  {id:'interval05',label:'contour interval 0.5 m',intervalM:0.5},
  {id:'cellSpacing',label:'cell matched to point spacing',cell:spacingCell},
  {id:'tol2',label:'two-cell tolerance',tolCells:2},
  {id:'fixed1',label:'n_t = 1 for every crop',fixed:1},
  {id:'fixed2',label:'n_t = 2 for every crop',fixed:2},
  {id:'fixed4',label:'n_t = 4 for every crop',fixed:4},
  {id:'fixed8',label:'n_t = 8 for every crop',fixed:8},
  {id:'fixedPooled',label:'n_t = median of the crop medians',fixed:'pooled'},
];

/** EC-DP record from the independent reference meet, to compare with the direct minimum. */
function meetRecord(edges){
  const m=typedMeet(edges.map(e=>{const support={},app={};
    for(const [ch,k] of [['raw-measured-support','M'],['geometric-interpolation-support','I']]){if(e.typed[k]!=null){support[ch]=e.typed[k]/100;app[ch]={applicable:true};}else app[ch]={applicable:false};}
    return {provenance:[...S.provSet(e)].map(p=>p==='M'?'measured':'interpolated'),support,applicability:app};}));
  const v=ch=>m.support[ch]==null?null:m.support[ch]*100;
  return {M:v('raw-measured-support'),I:v('geometric-interpolation-support'),prov:new Set(m.provenance.map(p=>p==='measured'?'M':'I'))};
}

function scoreCrop(spec,st,t,baseDtmCheck){
  const o={cut:st.cut,intervalM:st.intervalM,confidence:st.confidence,dtmParams:st.dtmParams};
  const R=S.tryRuns(spec,o);
  const out={spans:0,promoted:0,provLoss:0,ecPromoted:0,scored:0,qualifying:0,ep:{ca:0,fa:0,wr:0},ec:{ca:0,fa:0,wr:0},medianCount:null};
  if(!R)return out;
  out.medianCount=medianCount(R.raster.counts);
  if(baseDtmCheck){const chk=withBeta(0.8)(R.dtm,null,R.grid);for(let i=0;i<chk.length;i++)if(chk[i]!==R.dtm.confidence[i])throw Error(`${spec.id}: beta = 0.8 does not reproduce the module's support at cell ${i}`);}
  const tol=R.tol*(st.tolCells||1);
  for(const run of R.runs){
    const keep=A.dpIndices(run.vertices,tol);
    for(let j=0;j<keep.length-1;j++){
      const a=keep[j],b=keep[j+1],arc=run.edges.slice(a,b),ep=S.recordOf([run.edges[a],run.edges[b-1]]),ec=S.recordOf(arc),ref=meetRecord(arc);
      for(const ch of ['M','I'])if((ec[ch]==null)!==(ref[ch]==null)||(ec[ch]!=null&&Math.abs(ec[ch]-ref[ch])>1e-9))throw Error(`${spec.id}: complete-source minimum differs from the reference meet`);
      if(ref.prov.size!==ec.prov.size)throw Error(`${spec.id}: provenance differs from the reference meet`);
      out.spans++;if(S.promotedOver(ep,ec))out.promoted++;if(A.misses(ep.prov,ec.prov))out.provLoss++;if(S.promotedOver(ref,ec))out.ecPromoted++;
      const pEp=S.passes(ep,t),pEc=S.passes(ref,t);
      for(let k=a;k<b;k++){
        const len=S.edgeLen(run,k),ok=S.passes(S.recordOf([run.edges[k]]),t);
        out.scored+=len;if(ok)out.qualifying+=len;
        for(const [m,p] of [['ep',pEp],['ec',pEc]]){if(p)out[m][ok?'ca':'fa']+=len;else if(ok)out[m].wr+=len;}
      }
    }
  }
  return out;
}

function summarise(crops){
  const rated=c=>c.spans>=MIN_SPANS,rate=c=>100*c.promoted/c.spans,sum=(set,f)=>set.reduce((s,c)=>s+f(c),0);
  const med=set=>{const v=set.filter(rated).map(rate);return v.length?S.quant(v,.5):null;};
  const fa=set=>{const d=sum(set,c=>c.scored);return d?1000*sum(set,c=>c.ep.fa)/d:null;};
  const ret=(set,m)=>{const d=sum(set,c=>c.qualifying);return d?100*sum(set,c=>c[m].ca)/d:null;};
  const r=crops.filter(rated).map(rate),spans=sum(crops,c=>c.spans);
  return {
    cropsScored:crops.filter(c=>c.spans>0).length,cropsWithPromotion:crops.filter(c=>c.promoted>0).length,
    cropsWithAtLeast20Spans:r.length,medianPct:S.round(S.quant(r,.5),1),q1Pct:S.round(S.quant(r,.25),1),q3Pct:S.round(S.quant(r,.75),1),
    median95:S.bootstrap(crops,med,{digits:1}),
    spans,pooledPromotionPct:S.round(100*sum(crops,c=>c.promoted)/spans,1),pooledProvenanceLossPct:S.round(100*sum(crops,c=>c.provLoss)/spans,1),
    scoredKm:S.round(sum(crops,c=>c.scored)/1000),qualifyingKm:S.round(sum(crops,c=>c.qualifying)/1000),
    cropsWithQualifyingLength:crops.filter(c=>c.qualifying>0).length,cropsWithFalseAcceptance:crops.filter(c=>c.ep.fa>0).length,
    endpointFalseAcceptPerKm:S.round(fa(crops)),endpointFalseAccept95:S.bootstrap(crops,fa),
    endpointRetentionPct:S.round(ret(crops,'ep')),endpointRetention95:S.bootstrap(crops,set=>ret(set,'ep')),
    ecdpRetentionPct:S.round(ret(crops,'ec')),ecdpRetention95:S.bootstrap(crops,set=>ret(set,'ec')),
    retentionDifferencePoints:S.round(ret(crops,'ec')-ret(crops,'ep')),retentionDifference95:S.bootstrap(crops,set=>{const a=ret(set,'ec'),b=ret(set,'ep');return a==null?null:a-b;}),
    ecdpPromotions:sum(crops,c=>c.ecPromoted),ecdpFalseAcceptM:S.round(sum(crops,c=>c.ec.fa),6),
  };
}

// the fixed target of D18: the median over the crops of the crop median counts
const base=S.sampleSpecs().map(spec=>scoreCrop(spec,{id:'baseline'},66,true));
const pooledTarget=S.quant(base.map(c=>c.medianCount).filter(x=>x!=null),.5);
const rows=[];
for(const st of SETTINGS){
  const specs=S.sampleSpecs(st.cell||1),t=st.cut?st.cut[1]:66;
  const fixed=st.fixed==='pooled'?pooledTarget:st.fixed;
  const run={...st,dtmParams:fixed!=null?()=>({targetCount:fixed}):st.dtm};
  const crops=st.id==='baseline'?base:specs.map(spec=>scoreCrop(spec,run,t,false));
  const row={id:st.id,setting:st.label,queryThreshold:t,...summarise(crops)};
  if(fixed!=null){row.fixedTargetCount=fixed;row.cropsWithMedianCountBelowTarget=base.filter(c=>c.medianCount<fixed).length;}
  if(st.cell)row.cellSizesM=[...new Set(specs.map(s=>s.grid.cellSizeM))].sort((a,b)=>a-b);
  rows.push(row);
  process.stderr.write(`${st.id}: promotion crops ${row.cropsWithPromotion}/${crops.length}, median ${row.medianPct} [${row.median95.lo}, ${row.median95.hi}], FA ${row.endpointFalseAcceptPerKm} m/km, retention ${row.endpointRetentionPct} / ${row.ecdpRetentionPct}\n`);
}
const b=rows[0],cs=rows.find(r=>r.id==='cellSpacing'),t2=rows.find(r=>r.id==='tol2');
const checks={
  baselineReproducesD4D5D8:b.cropsWithPromotion===59&&b.cropsWithAtLeast20Spans===56&&b.medianPct===20.6&&b.q1Pct===13.5&&b.q3Pct===33.1&&b.spans===14058
    &&b.endpointFalseAcceptPerKm===20.94&&b.endpointRetentionPct===65.12&&b.ecdpRetentionPct===44.61&&b.cropsWithQualifyingLength===21&&b.cropsWithFalseAcceptance===13,
  cellSpacingReproducesD8:cs.cropsWithPromotion===56&&cs.cropsWithAtLeast20Spans===52&&cs.medianPct===23.9&&cs.q1Pct===14&&cs.q3Pct===34.2&&cs.spans===12336,
  twoCellReproducesD8:t2.cropsWithPromotion===59&&t2.cropsWithAtLeast20Spans===56&&t2.medianPct===33.6&&t2.q1Pct===24.4&&t2.q3Pct===42.5&&t2.spans===10525,
  ecdpNoPromotionNoFalseAcceptance:rows.every(r=>r.ecdpPromotions===0&&r.ecdpFalseAcceptM===0),
  betaReproducesModuleField:true,
};
const out={driver:'sensitivity of the sample results to parameters; the sample under one fixed evidence standard',rules:'docs/RULES_ADDITIONAL_TESTS.md, D17 and D18',
  crops:base.length,bootstrap:{replicates:2000,generator:'xorshift32',seed:20261220,unit:'whole crops'},
  pooledMedianOfCropMedianCounts:pooledTarget,cropMedianCounts:{min:Math.min(...base.map(c=>c.medianCount)),q1:S.quant(base.map(c=>c.medianCount),.25),median:pooledTarget,q3:S.quant(base.map(c=>c.medianCount),.75),max:Math.max(...base.map(c=>c.medianCount))},
  checks,rows};
fs.writeFileSync(path.join(S.ROOT,'results','parameter_sensitivity_r1.json'),JSON.stringify(out,null,1)+'\n');
console.log(JSON.stringify(checks));
if(!Object.values(checks).every(Boolean))process.exitCode=1;
