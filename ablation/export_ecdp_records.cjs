#!/usr/bin/env node
'use strict';
/**
 * JavaScript side of the EC-DP / EC-wrap agreement test (rules: docs/RULES_ADDITIONAL_TESTS.md, D20).
 * Usage: node ablation/export_ecdp_records.cjs OUT.json
 * For the four crops and the sample, as recorded and with missing values injected, writes each line
 * (vertices, per-edge records), its DP output and the EC-DP record of every output segment: source
 * interval, provenance union, and per channel the state and minimum from the reference meet, the
 * shares of the applicable length at or above 66 and 33, and the share of the segment's length to
 * which the channel applies. ablation/ecdp_ecwrap_agreement.py compares these with EC-wrap.
 */
const fs=require('node:fs');
const S=require('./second_set.cjs');
const {A}=S;
const {typedMeet}=require('../js-study/reference/compiled/typedEvidenceOperators.js');
const CH={M:'raw-measured-support',I:'geometric-interpolation-support'},P_MISSING=0.05,SEED=20261221;
const applies=(e,k)=>e.provenance===k||e.provenance==='X';
if(!process.argv[2]){console.error('usage: export_ecdp_records.cjs OUT.json');process.exit(2);}

function injectMissing(edges,rng){
  const drop=S.dropOneValue(edges,rng,P_MISSING);
  return edges.map((e,k)=>{const o={M:e.typed.M,I:e.typed.I,provenance:e.provenance};if(drop[k])o[drop[k]]=null;return o;});
}
function record(V,E,a,b){
  const src=[];for(let k=a;k<b;k++){const e=E[k],support={},applicability={};
    for(const c of ['M','I']){applicability[CH[c]]={applicable:applies(e,c)};if(applies(e,c)&&e[c]!=null)support[CH[c]]=e[c]/100;}
    src.push({provenance:e.provenance==='X'?['measured','interpolated']:[e.provenance==='M'?'measured':'interpolated'],support,applicability});}
  const m=typedMeet(src),len=k=>Math.hypot(V[k+1][0]-V[k][0],V[k+1][1]-V[k][1]);
  let whole=0;for(let k=a;k<b;k++)whole+=len(k);
  const rec={interval:[a,b],provenance:m.provenance.map(p=>p==='measured'?'M':'I').sort(),state:{},min:{},profile:{},cover:{}};
  for(const c of ['M','I']){
    const v=m.support[CH[c]],state=v!=null?'value':(m.unavailable||[]).includes(CH[c])?'unavailable':'not_applicable';
    rec.state[c]=state;
    let tot=0,g66=0,g33=0,cov=0,orig=null;
    for(let k=a;k<b;k++){if(!applies(E[k],c))continue;const l=len(k);cov+=l;if(E[k][c]==null)continue;tot+=l;if(E[k][c]>=66)g66+=l;if(E[k][c]>=33)g33+=l;if(v!=null&&E[k][c]/100===v)orig=E[k][c];}
    if(state==='value'&&orig==null)throw Error('meet value not found among the sources');
    rec.min[c]=state==='value'?orig:null;
    rec.profile[c]=state==='value'&&tot>0?{66:g66/tot,33:g33/tot}:null;
    rec.cover[c]=whole>0?cov/whole:null;
  }
  return rec;
}
function exportSet(sites){
  const out={recorded:[],missing:[]},rng=S.mulberry32(SEED);
  for(const s of sites)s.runs.forEach((run,li)=>{
    const V=run.vertices.map(v=>[v.x,v.y]),keep=A.dpIndices(run.vertices,s.tol);
    for(const variant of ['recorded','missing']){
      const E=variant==='recorded'?run.edges.map(e=>({M:e.typed.M,I:e.typed.I,provenance:e.provenance})):injectMissing(run.edges,rng);
      const recs=[];for(let j=0;j<keep.length-1;j++)recs.push(record(V,E,keep[j],keep[j+1]));
      out[variant].push({id:`${s.id}:${li}`,V,E,out:keep.map(i=>V[i]),recs});
    }
  });
  return out;
}
const sets={fourCrops:exportSet(A.DATASETS.map(d=>({id:d.id,...S.buildRuns(d)})))};
const specs=S.sampleSpecs();
if(specs)sets.sample=exportSet(specs.map(d=>{const R=S.tryRuns(d);return {id:d.id,runs:R?R.runs:[],tol:R?R.tol:1};}));
fs.writeFileSync(process.argv[2],JSON.stringify({seed:SEED,missingProbability:P_MISSING,sets}));
for(const [n,s] of Object.entries(sets))console.log(`${n}: ${s.recorded.length} lines, ${s.recorded.reduce((t,l)=>t+l.recs.length,0)} segments`);
