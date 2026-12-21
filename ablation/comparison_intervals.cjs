#!/usr/bin/env node
'use strict';
/**
 * Intervals for the method comparison and the toolchain audit
 * (rules: docs/RULES_ADDITIONAL_TESTS.md, D27).
 * Usage: node ablation/comparison_intervals.cjs
 * Method comparison: pooled promotion and provenance-loss rates of every method with intervals from
 * 2,000 bootstrap replicates that resample whole lines within each site, and the difference of each
 * method from DP on the same resampled lines. Toolchain audit: a Wilson 95 % interval for each rate.
 * Output: results/comparison_intervals_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const A=require('./reconstruct_ablation.cjs');
const B=require('./baselines.cjs');
const S=require('./second_set.cjs');
const REPS=2000,SEED=20261220;

// the method definitions of ablation/baselines.cjs (evaluateSite); the totals are checked against its published output below
const provBoundaries=edges=>{const f=new Set();for(let i=1;i<edges.length;i++)if(edges[i].provenance!==edges[i-1].provenance)f.add(i);return f;};
const binKey=(e,b)=>{const q=v=>v==null?'-':b===0?String(v):String(Math.floor(v/b));return`${e.provenance}|${q(e.typed.M)}|${q(e.typed.I)}`;};
const band=v=>v==null?'-':v>=66?'2':v>=33?'1':'0';
const bandBoundaries=edges=>{const f=new Set();const k=e=>`${e.provenance}|${band(e.typed.M)}|${band(e.typed.I)}`;for(let i=1;i<edges.length;i++)if(k(edges[i])!==k(edges[i-1]))f.add(i);return f;};
const splitBoundaries=(edges,b)=>{const f=new Set();for(let i=1;i<edges.length;i++)if(binKey(edges[i],b)!==binKey(edges[i-1],b))f.add(i);return f;};
const methods=tol=>[
  {id:'DP',keep:r=>A.dpIndices(r.vertices,tol),attribution:'endpoint'},
  {id:'BOUNDARY',keep:r=>B.dpWithForced(r.vertices,provBoundaries(r.edges),tol),attribution:'endpoint'},
  ...[0,10,25].map(b=>({id:`SPLIT-${b}`,keep:r=>B.dpWithForced(r.vertices,splitBoundaries(r.edges,b),tol),attribution:'endpoint'})),
  {id:'SPLIT-T',keep:r=>B.dpWithForced(r.vertices,bandBoundaries(r.edges),tol),attribution:'endpoint'},
  {id:'SPLIT-T-EC',keep:r=>B.dpWithForced(r.vertices,bandBoundaries(r.edges),tol),attribution:'complete'},
  {id:'DP-MEAN',keep:r=>A.dpIndices(r.vertices,tol),attribution:'lengthMean'},
  {id:'EC-DP',keep:r=>A.dpIndices(r.vertices,tol),attribution:'complete'},
];
const BY_RULE=new Set(['SPLIT-T-EC','EC-DP']); // complete-source records: no promotion and no provenance loss by construction

// per site, per method, per line: [spans, promoted, provenance loss]
const sites=A.DATASETS.map(spec=>{
  const {runs,tol}=B.featureRuns(spec),per={};
  for(const m of methods(tol))per[m.id]=runs.map(r=>{const acc={spans:0,promoted:0,provLoss:0,maxPromotion:0,length:0,overLength:0,underLength:0,overPts:0,underPts:0};B.scoreSpans(r,m.keep(r),m.attribution,acc);return [acc.spans,acc.promoted,acc.provLoss];});
  return {id:spec.id,label:spec.label,lines:runs.length,per};
});
const IDS=Object.keys(sites[0].per);
const totals=(pick)=>{const t={};for(const id of IDS){let s=0,p=0,l=0;sites.forEach((site,si)=>{for(const i of pick[si]){const x=site.per[id][i];s+=x[0];p+=x[1];l+=x[2];}});t[id]={spans:s,promoted:p,loss:l,promPct:100*p/s,lossPct:100*l/s};}return t;};
const all=sites.map(s=>s.per.DP.map((_,i)=>i)),point=totals(all);
const rng=S.xorshift32(SEED),reps=[];
for(let b=0;b<REPS;b++)reps.push(totals(sites.map(s=>Array.from({length:s.lines},()=>Math.floor(rng()*s.lines)))));
const ci=f=>{const v=reps.map(f);return [S.round(S.quant(v,.025),2),S.round(S.quant(v,.975),2)];};
const rows=IDS.map(id=>{
  const p=point[id],dProm=ci(r=>r[id].promPct-r.DP.promPct),dLoss=ci(r=>r[id].lossPct-r.DP.lossPct);
  return {method:id,spans:p.spans,promoted:p.promoted,promotionPct:S.round(p.promPct,2),promotion95:ci(r=>r[id].promPct),
    provenanceLoss:p.loss,provenanceLossPct:S.round(p.lossPct,2),provenanceLoss95:ci(r=>r[id].lossPct),
    ...(id==='DP'?{}:{promotionMinusDpPoints:S.round(p.promPct-point.DP.promPct,2),promotionMinusDp95:dProm,promotionDiffersFromDp:dProm[0]>0||dProm[1]<0,
      provenanceLossMinusDpPoints:S.round(p.lossPct-point.DP.lossPct,2),provenanceLossMinusDp95:dLoss,provenanceLossDiffersFromDp:dLoss[0]>0||dLoss[1]<0}),
    zeroByRule:BY_RULE.has(id)};
});
// per site, each method resampled on that site's lines alone
const perSite=sites.map((site,si)=>{
  const r2=S.xorshift32(SEED),draws=Array.from({length:REPS},()=>Array.from({length:site.lines},()=>Math.floor(r2()*site.lines)));
  const tot=(id,pick)=>{let s=0,p=0,l=0;for(const i of pick){const x=site.per[id][i];s+=x[0];p+=x[1];l+=x[2];}return [s?100*p/s:null,s?100*l/s:null,s,p,l];};
  return {site:site.label,lines:site.lines,methods:IDS.map(id=>{const pt=tot(id,all[si]),bs=draws.map(d=>tot(id,d)),q=(k,f)=>S.round(S.quant(bs.map(x=>x[k]).filter(x=>x!=null),f),1);
    return {method:id,spans:pt[2],promoted:pt[3],promotionPct:S.round(pt[0],1),promotion95:[q(0,.025),q(0,.975)],provenanceLoss:pt[4],provenanceLossPct:S.round(pt[1],1),provenanceLoss95:[q(1,.025),q(1,.975)]};})};
});

function wilson(k,n){const z=1.959963984540054,p=k/n,d=1+z*z/n,c=(p+z*z/(2*n))/d,h=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;return [S.round(100*Math.max(0,c-h),1),S.round(100*Math.min(1,c+h),1)];}
const toolFile=path.join(S.ROOT,'results','toolchain_audit_r3.json');let toolchain=null;
if(fs.existsSync(toolFile)){
  toolchain=[];
  for(const s of JSON.parse(fs.readFileSync(toolFile,'utf8')).sites)for(const [tool,r] of Object.entries(s))if(r&&typeof r==='object'&&r.spans!=null)
    toolchain.push({site:s.site,toolchain:tool,spans:r.spans,promoted:r.endpointPromotion,promotionPct:r.endpointPromotionPct,promotionWilson95:wilson(r.endpointPromotion,r.spans),
      provenanceLoss:r.endpointProvenanceLoss,provenanceLossPct:r.endpointProvenanceLossPct,provenanceLossWilson95:wilson(r.endpointProvenanceLoss,r.spans)});
}
// the per-method totals must equal the published comparison
const pub=JSON.parse(fs.readFileSync(path.join(S.ROOT,'results','baselines_r2.json'),'utf8'));
let same=true;
sites.forEach((site,si)=>{for(const m of pub.sites[si].methods){const x=site.per[m.method];if(!x){same=false;continue;}
  const s=x.reduce((t,v)=>[t[0]+v[0],t[1]+v[1],t[2]+v[2]],[0,0,0]);if(s[0]!==m.spans||s[1]!==m.supportPromotionCount||s[2]!==m.provenanceLossCount)same=false;}});
const checks={reproducesPublishedComparison:same&&pub.sites.every(s=>s.methods.length===IDS.length),
  completeSourceMethodsShowNone:rows.filter(r=>r.zeroByRule).every(r=>r.promoted===0&&r.provenanceLoss===0)};
fs.writeFileSync(path.join(S.ROOT,'results','comparison_intervals_r1.json'),JSON.stringify({driver:'intervals for the method comparison and the toolchain audit',rules:'docs/RULES_ADDITIONAL_TESTS.md, D27',
  bootstrap:{replicates:REPS,generator:'xorshift32',seed:SEED,unit:'whole lines, resampled within each site'},checks,pooled:rows,perSite,toolchainAudit:toolchain},null,1)+'\n');
for(const r of rows)console.log(`${r.method.padEnd(11)} spans ${String(r.spans).padStart(4)} promotion ${r.promotionPct}% [${r.promotion95}] loss ${r.provenanceLossPct}% [${r.provenanceLoss95}]`+(r.method==='DP'?'':`  vs DP: ${r.promotionMinusDpPoints} [${r.promotionMinusDp95}]${r.promotionDiffersFromDp?' *':''}  loss ${r.provenanceLossMinusDpPoints} [${r.provenanceLossMinusDp95}]${r.provenanceLossDiffersFromDp?' *':''}`));
if(toolchain)console.log(`toolchain audit: ${toolchain.length} rates; widest promotion interval ${Math.max(...toolchain.map(t=>t.promotionWilson95[1]-t.promotionWilson95[0])).toFixed(1)} points, narrowest ${Math.min(...toolchain.map(t=>t.promotionWilson95[1]-t.promotionWilson95[0])).toFixed(1)}`);
console.log(JSON.stringify(checks));
if(!Object.values(checks).every(Boolean))process.exitCode=1;
