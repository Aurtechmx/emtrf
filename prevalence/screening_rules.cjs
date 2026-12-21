#!/usr/bin/env node
'use strict';
/**
 * Screening under other aggregation rules, with a cost model (rules: docs/RULES_ADDITIONAL_TESTS.md, D24).
 * Usage: node prevalence/screening_rules.cjs
 * Record rules on DP geometry: ENDPOINT, MIN (EC-DP), MEAN, SHARE-90; and SPLIT-T with complete-source
 * records on its own geometry. Query: measured support >= t and provenance measured only, t = 66, 33, 50.
 * Run under the reference support functions and the three alternative support profiles.
 * Output: results/screening_rules_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('../ablation/second_set.cjs');
const {A}=S;
const {dpWithForced}=require('../ablation/baselines.cjs');
const {PROFILES}=require('../ablation/support_profiles.cjs');
if(!S.sampleSpecs()){console.log('screening rules: crops not present, skipped');process.exit(0);}
const THR=[66,33,50],RULES=['ENDPOINT','MIN','MEAN','SHARE-90','SPLIT-T-EC'],COSTS=[1,2,5,10,20];

const band=v=>v==null?'-':v>=66?'2':v>=33?'1':'0';
const classKey=e=>`${e.provenance}|${band(e.typed.M)}|${band(e.typed.I)}`;
const bandBoundaries=edges=>{const f=new Set();for(let i=1;i<edges.length;i++)if(classKey(edges[i])!==classKey(edges[i-1]))f.add(i);return f;};

function scoreCrop(spec,profile){
  const R=S.tryRuns(spec,{confidence:PROFILES[profile]||undefined});
  const out={};for(const t of THR){out[t]={scored:0,qualifying:0};for(const r of RULES)out[t][r]={ca:0,fa:0,wr:0};}
  if(!R)return out;
  for(const run of R.runs){
    const lens=run.edges.map((_,k)=>S.edgeLen(run,k));
    const own=run.edges.map(e=>S.recordOf([e]));
    for(const t of THR)for(let k=0;k<lens.length;k++){out[t].scored+=lens[k];if(S.passes(own[k],t))out[t].qualifying+=lens[k];}
    const geoms={dp:A.dpIndices(run.vertices,R.tol),split:dpWithForced(run.vertices,bandBoundaries(run.edges),R.tol)};
    for(const [g,keep] of Object.entries(geoms)){
      for(let j=0;j<keep.length-1;j++){
        const a=keep[j],b=keep[j+1],arc=run.edges.slice(a,b),min=S.recordOf(arc);
        let spanLen=0,wM=0,sM=0;
        for(let k=a;k<b;k++){spanLen+=lens[k];if(run.edges[k].typed.M!=null){wM+=lens[k];sM+=lens[k]*run.edges[k].typed.M;}}
        const mean={M:wM>0?sM/wM:null,I:null,prov:min.prov};
        for(const t of THR){
          let qual=0;for(let k=a;k<b;k++)if(S.passes(own[k],t))qual+=lens[k];
          const accept=g==='dp'
            ?{ENDPOINT:S.passes(S.recordOf([run.edges[a],run.edges[b-1]]),t),MIN:S.passes(min,t),MEAN:S.passes(mean,t),'SHARE-90':qual>=0.9*spanLen-1e-12}
            :{'SPLIT-T-EC':S.passes(min,t)};
          for(const [r,acc] of Object.entries(accept)){const o=out[t][r];if(acc){o.ca+=qual;o.fa+=spanLen-qual;}else o.wr+=qual;}
        }
      }
    }
  }
  return out;
}

function measures(set,t,r){
  const sum=f=>set.reduce((s,c)=>s+f(c[t]),0),scored=sum(o=>o.scored),q=sum(o=>o.qualifying),ca=sum(o=>o[r].ca),fa=sum(o=>o[r].fa),wr=sum(o=>o[r].wr);
  return {acceptedM:ca+fa,precision:ca+fa>0?100*ca/(ca+fa):null,recall:q>0?100*ca/q:null,fa:scored?1000*fa/scored:null,wr:scored?1000*wr/scored:null,scored,q};
}
const breakEven=(set,t,r)=>{const m=measures(set,t,'MIN'),x=measures(set,t,r);return x.fa-m.fa>1e-12?(m.wr-x.wr)/(x.fa-m.fa):null;};

const result={},specs=S.sampleSpecs(),checks={};
for(const profile of Object.keys(PROFILES)){
  const crops=specs.map(spec=>scoreCrop(spec,profile));
  result[profile]={};
  for(const t of THR){
    const rows={},first=measures(crops,t,'MIN');
    for(const r of RULES){
      const m=measures(crops,t,r),ci=(f,d=2)=>{const b=S.bootstrap(crops,set=>f(measures(set,t,r)),{digits:d});return [b.lo,b.hi];};
      const row={acceptedKm:S.round(m.acceptedM/1000),accepted95:ci(x=>x.acceptedM/1000),precisionPct:S.round(m.precision),precision95:ci(x=>x.precision),recallPct:S.round(m.recall),recall95:ci(x=>x.recall),
        falseAcceptPerKm:S.round(m.fa),falseAccept95:ci(x=>x.fa),wrongRejectPerKm:S.round(m.wr),wrongReject95:ci(x=>x.wr),
        lossPerKm:Object.fromEntries(COSTS.map(c=>[c,S.round(c*m.fa+m.wr)])),loss95:Object.fromEntries(COSTS.map(c=>[c,ci(x=>c*x.fa+x.wr)]))};
      if(r!=='MIN'){const be=breakEven(crops,t,r);row.breakEvenCostRatio=S.round(be);
        const b=S.bootstrap(crops,set=>breakEven(set,t,r));row.breakEven95=[b.lo,b.hi];row.breakEvenDefinedReplicates=b.defined;}
      rows[r]=row;
    }
    result[profile][t]={scoredKm:S.round(first.scored/1000),qualifyingKm:S.round(first.q/1000),rules:rows};
  }
  process.stderr.write(`${profile}: `+THR.map(t=>`t=${t} `+RULES.map(r=>`${r} ${result[profile][t].rules[r].falseAcceptPerKm}/${result[profile][t].rules[r].recallPct}`).join(', ')).join(' | ')+'\n');
}
const ref=result.REFERENCE,split=JSON.parse(fs.readFileSync(path.join(S.ROOT,'results','query_split_r1.json'),'utf8')).query;
checks.endpointAndMinReproduceD5=[66,33].every(t=>{const e=ref[t].rules.ENDPOINT,m=ref[t].rules.MIN,p=split[t];
  return e.falseAcceptPerKm===p.endpoint.falseAcceptPerKm&&e.wrongRejectPerKm===p.endpoint.wrongRejectPerKm&&e.recallPct===p.endpoint.retentionPct&&m.wrongRejectPerKm===p.ecdp.wrongRejectPerKm&&m.recallPct===p.ecdp.retentionPct;});
checks.splitTReproducesD7=THR.every(t=>{const s=ref[t].rules['SPLIT-T-EC'],p=split[t].splitTEC;return s.falseAcceptPerKm===p.falseAcceptPerKm&&s.wrongRejectPerKm===p.wrongRejectPerKm&&s.recallPct===p.retentionPct;});
checks.minShowsNoFalseAcceptance=Object.values(result).every(p=>THR.every(t=>p[t].rules.MIN.falseAcceptPerKm===0&&(p[t].rules.MIN.precisionPct===100||p[t].rules.MIN.precisionPct===null)));
const out={driver:'screening under other aggregation rules, with a cost model',rules:'docs/RULES_ADDITIONAL_TESTS.md, D24',crops:specs.length,
  bootstrap:{replicates:2000,generator:'xorshift32',seed:20261220,unit:'whole crops'},
  definitions:{precision:'correctly accepted / accepted length',recall:'correctly accepted / qualifying length',loss:'c * false acceptance + wrong rejection, m per km of scored line',
    breakEvenCostRatio:'(WR_MIN - WR_R) / (FA_R - FA_MIN): MIN has the lower loss when c exceeds it; null when the false acceptances are equal'},
  checks,profiles:result};
fs.writeFileSync(path.join(S.ROOT,'results','screening_rules_r1.json'),JSON.stringify(out,null,1)+'\n');
console.log(JSON.stringify(checks));
if(!Object.values(checks).every(Boolean))process.exitCode=1;
