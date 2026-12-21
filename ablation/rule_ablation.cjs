#!/usr/bin/env node
'use strict';
/**
 * One rule switched off at a time (rules: docs/RULES_ADDITIONAL_TESTS.md, D16).
 * Usage: node ablation/rule_ablation.cjs
 * FULL applies the six rules of the contract through the reference meet. Six variants each replace
 * one rule by a shortcut and keep the other five. Unsupported edges, missing values and scope
 * declarations do not occur in field lines and are injected at fixed rates with fixed seeds; the
 * results for rules (ii), (iv) and (v) therefore depend on those rates.
 * Output: results/rule_ablation_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('./second_set.cjs');
const {A}=S;
const {typedMeet}=require('../js-study/reference/compiled/typedEvidenceOperators.js');
const CH={M:'raw-measured-support',I:'geometric-interpolation-support'},PROV={M:'measured',I:'interpolated'};
const SEEDS=[1,2,3,4,5].map(s=>20261220+s),P_UNSUPPORTED=0.02,P_MISSING=0.05,P_SCOPE=0.5,T=66;
const VARIANTS=['FULL','no (i)','no (ii)','no (iii)','no (iv)','no (v)','no (vi)'];
const applies=(e,k)=>e.provenance===k||e.provenance==='X';

/** Injected state of every edge of a line. Draw order: one draw per interior edge (unsupported); then
 *  per supported edge one draw (missing) and, when missing with two applicable channels, one more;
 *  then for lines of at least four edges one draw (scope or not), and if so one for the cut and one
 *  for the pattern. */
function inject(run,rng){
  const n=run.edges.length,st=run.edges.map(()=>({unsupported:false,missing:null,scope:null}));
  for(let k=1;k<n-1;k++)if(rng()<P_UNSUPPORTED)st[k].unsupported=true;
  for(let k=0;k<n;k++){
    if(st[k].unsupported)continue;
    if(rng()<P_MISSING){const c=['M','I'].filter(x=>applies(run.edges[k],x));st[k].missing=c.length===2?(rng()<0.5?'M':'I'):c[0];}
  }
  if(n>=4&&rng()<P_SCOPE){
    const cut=1+Math.floor(rng()*(n-1)),nested=rng()<0.5;
    for(let k=0;k<n;k++)if(!st[k].unsupported)st[k].scope=k<cut?(nested?['a','b']:['a']):['b'];
  }
  return st;
}
const NONE={unsupported:false,missing:null,scope:null};

/** Typed record of one source edge. opt.skipMissing: a channel with a missing value is treated as not
 *  applicable (rule iv off). opt.noScope: scope declarations are dropped (rule v off). */
function source(e,st,id,opt={}){
  const support={},applicability={};
  for(const k of ['M','I']){
    if(!applies(e,k)||(opt.skipMissing&&st.missing===k)){applicability[CH[k]]={applicable:false};continue;}
    applicability[CH[k]]=st.scope&&!opt.noScope?{applicable:true,scope:st.scope}:{applicable:true};
    if(st.missing!==k)support[CH[k]]=e.typed[k]/100;
  }
  return {provenance:[...S.provSet(e)].map(p=>PROV[p]),support,applicability,lineage:[id]};
}

/** Record a variant writes for the supported edges ks (indices into the line) it replaces. */
function recordFor(variant,run,st,ks,lineId){
  if(!ks.length)return null;
  const id=k=>`${lineId}:${k}`,src=opt=>ks.map(k=>source(run.edges[k],st[k],id(k),opt));
  const first=ks[0],last=ks[ks.length-1];
  if(variant==='no (iv)'){
    const rec=typedMeet(src({skipMissing:true})),full=typedMeet(src());
    // the other five rules stay: a channel withheld for an empty scope stays withheld, and scopes are those of the full meet
    const out={...rec,support:{...rec.support}};
    for(const k of ['M','I']){
      const declaring=ks.filter(x=>applies(run.edges[x],k)&&st[x].scope),inter=declaring.reduce((t,x)=>t==null?[...st[x].scope]:t.filter(v=>st[x].scope.includes(v)),null);
      if(inter&&!inter.length){delete out.support[CH[k]];}
      else if(inter&&out.support[CH[k]]!=null)out.scope={...(out.scope||{}),[CH[k]]:inter};
    }
    out.lineage=full.lineage;out.provenance=full.provenance;
    return out;
  }
  if(variant==='no (v)'){
    const rec=typedMeet(src({noScope:true})),out={...rec,scope:{}};
    for(const k of ['M','I'])if(rec.support[CH[k]]!=null&&applies(run.edges[first],k)&&st[first].scope)out.scope[CH[k]]=st[first].scope;
    return out;
  }
  const rec=typedMeet(src());
  if(variant==='no (i)')return {...rec,provenance:['measured','interpolated'].filter(p=>[first,last].some(k=>[...S.provSet(run.edges[k])].map(x=>PROV[x]).includes(p)))};
  if(variant==='no (iii)'){
    const out={...rec,support:{...rec.support},scope:{...(rec.scope||{})}};
    for(const k of ['M','I']){
      if(rec.support[CH[k]]==null)continue; // unavailable or not carried under the other rules: unchanged
      const v=[first,last].filter(x=>applies(run.edges[x],k)&&st[x].missing!==k).map(x=>run.edges[x].typed[k]/100);
      if(v.length)out.support[CH[k]]=Math.min(...v);else{delete out.support[CH[k]];delete out.scope[CH[k]];}
    }
    return out;
  }
  if(variant==='no (vi)')return {...rec,lineage:[...new Set([id(first),id(last)])]};
  return rec; // FULL and no (ii)
}

/** Query: measured support >= 66, provenance measured only, valid for scope a. */
const recordPasses=rec=>rec!=null&&rec.support[CH.M]!=null&&rec.support[CH.M]>=T/100&&rec.provenance.length===1&&rec.provenance[0]==='measured'
  &&(rec.scope==null||rec.scope[CH.M]==null||rec.scope[CH.M].includes('a'));
const edgePasses=(e,st)=>!st.unsupported&&e.provenance==='M'&&st.missing!=='M'&&e.typed.M>=T&&(st.scope==null||st.scope.includes('a'));

function emptyAcc(){return {segments:0,retainedVertices:0,promotion:0,provenanceLoss:0,replacesUnsupported:0,valueWhereNone:0,scopeWidened:0,lineageIncomplete:0,
  replacedSupportedEdges:0,edgesNotInLineage:0,scoredM:0,qualifyingM:0,falseAcceptM:0,acceptedQualifyingM:0};}

/** Scores one output segment against the raw injected sources (no use of the meet). */
function scoreSegment(acc,rec,run,st,a,b,lineId){
  const all=[];for(let k=a;k<b;k++)all.push(k);
  const sup=all.filter(k=>!st[k].unsupported);
  acc.segments++;
  if(all.some(k=>st[k].unsupported))acc.replacesUnsupported++;
  let prom=false,none=false,wide=false;
  for(const k of ['M','I']){
    const reported=rec?rec.support[CH[k]]:null;if(reported==null)continue;
    const carrying=sup.filter(x=>applies(run.edges[x],k)&&st[x].missing!==k);
    if(carrying.length&&reported>Math.min(...carrying.map(x=>run.edges[x].typed[k]/100))+1e-12)prom=true;
    if(sup.some(x=>applies(run.edges[x],k)&&st[x].missing===k))none=true;
    const declaring=sup.filter(x=>applies(run.edges[x],k)&&st[x].scope);
    if(declaring.length){
      const inter=declaring.reduce((t,x)=>t==null?[...st[x].scope]:t.filter(v=>st[x].scope.includes(v)),null),rs=rec.scope?rec.scope[CH[k]]:null;
      if(!inter.length||rs==null||rs.some(v=>!inter.includes(v)))wide=true;
    }
  }
  if(prom)acc.promotion++;if(none)acc.valueWhereNone++;if(wide)acc.scopeWidened++;
  if(sup.length){
    const truth=new Set();for(const k of sup)for(const p of S.provSet(run.edges[k]))truth.add(PROV[p]);
    if(!rec||[...truth].some(p=>!rec.provenance.includes(p)))acc.provenanceLoss++;
    const lin=new Set(rec?rec.lineage||[]:[]),miss=sup.filter(k=>!lin.has(`${lineId}:${k}`)).length;
    acc.replacedSupportedEdges+=sup.length;acc.edgesNotInLineage+=miss;if(miss)acc.lineageIncomplete++;
  }
  const accept=recordPasses(rec);
  for(const k of all){const len=S.edgeLen(run,k),ok=edgePasses(run.edges[k],st[k]);if(accept){if(ok)acc.acceptedQualifyingM+=len;else acc.falseAcceptM+=len;}}
}

function scoreLines(runs,tol,states,acc,variants){
  runs.forEach((run,li)=>{
    const st=states?states[li]:run.edges.map(()=>NONE),n=run.edges.length;
    for(const v of variants){
      const a=acc[v];
      if(v==='FULL'||v==='no (ii)')for(let k=0;k<n;k++){const len=S.edgeLen(run,k);a.scoredM+=len;if(edgePasses(run.edges[k],st[k]))a.qualifyingM+=len;}
      if(v==='no (ii)'){
        const keep=A.dpIndices(run.vertices,tol);a.retainedVertices+=keep.length;
        for(let j=0;j<keep.length-1;j++){const ks=[];for(let k=keep[j];k<keep[j+1];k++)if(!st[k].unsupported)ks.push(k);
          scoreSegment(a,recordFor(v,run,st,ks,li),run,st,keep[j],keep[j+1],li);}
        continue;
      }
      if(v!=='FULL'){a.scoredM=acc.FULL.scoredM;a.qualifyingM=acc.FULL.qualifyingM;}
      // rule (ii) in force: split at unsupported edges; each supported piece is simplified on its own
      let k=0;
      while(k<n){
        if(st[k].unsupported){k++;continue;}
        let e=k;while(e<n&&!st[e].unsupported)e++;
        const keep=A.dpIndices(run.vertices.slice(k,e+1),tol,k);a.retainedVertices+=keep.length;
        for(let j=0;j<keep.length-1;j++){const ks=[];for(let x=keep[j];x<keep[j+1];x++)ks.push(x);
          scoreSegment(a,recordFor(v,run,st,ks,li),run,st,keep[j],keep[j+1],li);}
        k=e;
      }
    }
  });
}

function finish(acc,seeds){
  const out={};
  for(const [v,a] of Object.entries(acc)){
    const pct=x=>S.round(100*x/a.segments,2);
    out[v]={segments:a.segments,retainedVertices:a.retainedVertices,
      supportPromotion:a.promotion,supportPromotionPct:pct(a.promotion),provenanceLoss:a.provenanceLoss,provenanceLossPct:pct(a.provenanceLoss),
      replacesUnsupported:a.replacesUnsupported,replacesUnsupportedPct:pct(a.replacesUnsupported),valueWhereNone:a.valueWhereNone,valueWhereNonePct:pct(a.valueWhereNone),
      scopeWidened:a.scopeWidened,scopeWidenedPct:pct(a.scopeWidened),lineageIncomplete:a.lineageIncomplete,lineageIncompletePct:pct(a.lineageIncomplete),
      edgesNotInLineagePct:S.round(100*a.edgesNotInLineage/a.replacedSupportedEdges,2),
      scoredKm:S.round(a.scoredM/1000,3),qualifyingKm:S.round(a.qualifyingM/1000,3),falseAcceptM:S.round(a.falseAcceptM,2),falseAcceptPerKm:S.round(1000*a.falseAcceptM/a.scoredM,2),retentionPct:a.qualifyingM?S.round(100*a.acceptedQualifyingM/a.qualifyingM,2):null,
      passesOverLines:seeds};
  }
  return out;
}

function runSet(sites){ // sites: [{label, runs, tol}]
  const mk=vs=>Object.fromEntries(vs.map(v=>[v,emptyAcc()]));
  const plainV=['FULL','no (i)','no (iii)','no (vi)'],plain=mk(plainV),inj=mk(VARIANTS);
  const injected={unsupportedEdges:0,missingValues:0,linesWithScope:0,edges:0,lines:0};
  for(const s of sites)scoreLines(s.runs,s.tol,null,plain,plainV);
  for(const seed of SEEDS){
    const rng=S.mulberry32(seed);
    for(const s of sites){
      const states=s.runs.map(run=>inject(run,rng));
      for(const st of states){injected.lines++;injected.edges+=st.length;injected.unsupportedEdges+=st.filter(x=>x.unsupported).length;injected.missingValues+=st.filter(x=>x.missing).length;if(st.some(x=>x.scope))injected.linesWithScope++;}
      scoreLines(s.runs,s.tol,states,inj,VARIANTS);
    }
  }
  return {lines:sites.reduce((n,s)=>n+s.runs.length,0),edges:sites.reduce((n,s)=>n+s.runs.reduce((m,r)=>m+r.edges.length,0),0),
    sourceVertices:sites.reduce((n,s)=>n+s.runs.reduce((m,r)=>m+r.vertices.length,0),0),
    asRecorded:finish(plain,1),injectedOverFiveSeeds:injected,withInjection:finish(inj,SEEDS.length)};
}

const VIOL=['supportPromotion','provenanceLoss','replacesUnsupported','valueWhereNone','scopeWidened','lineageIncomplete'];
const OWN={'no (i)':'provenanceLoss','no (ii)':'replacesUnsupported','no (iii)':'supportPromotion','no (iv)':'valueWhereNone','no (v)':'scopeWidened','no (vi)':'lineageIncomplete'};
const sets={};
sets.fourCrops=runSet(A.DATASETS.map(d=>{const R=S.buildRuns(d);return {label:d.label,runs:R.runs,tol:R.tol};}));
const specs=S.sampleSpecs();
if(specs)sets.sample=runSet(specs.map(d=>{const R=S.tryRuns(d);return R?{label:d.id,runs:R.runs,tol:R.tol}:{label:d.id,runs:[],tol:1};}));
const checks={fullConformsEverywhere:true,exercised:{}};
for(const [name,set] of Object.entries(sets)){
  for(const part of ['asRecorded','withInjection']){const f=set[part].FULL;if(VIOL.some(k=>f[k]!==0)||f.falseAcceptM!==0)checks.fullConformsEverywhere=false;}
  checks.exercised[name]=Object.fromEntries(Object.entries(OWN).map(([v,k])=>[v,set.withInjection[v][k]>0]));
}
const out={driver:'one rule switched off at a time',rules:'docs/RULES_ADDITIONAL_TESTS.md, D16',
  injection:{unsupportedInteriorEdge:P_UNSUPPORTED,missingValue:P_MISSING,lineWithScopeChange:P_SCOPE,generator:'mulberry32',seeds:SEEDS},
  query:'measured support >= 66, provenance measured only, valid for scope a',checks,sets};
fs.writeFileSync(path.join(S.ROOT,'results','rule_ablation_r1.json'),JSON.stringify(out,null,1)+'\n');
for(const [name,set] of Object.entries(sets)){
  console.log(`${name}: ${set.lines} lines, ${set.edges} edges; injected over five seeds`,JSON.stringify(set.injectedOverFiveSeeds));
  for(const part of ['asRecorded','withInjection'])for(const [v,r] of Object.entries(set[part]))
    console.log(`  ${part.padEnd(13)} ${v.padEnd(8)} seg ${String(r.segments).padStart(6)} vert ${String(r.retainedVertices).padStart(6)} prom ${r.supportPromotionPct} loss ${r.provenanceLossPct} unsup ${r.replacesUnsupportedPct} none ${r.valueWhereNonePct} scope ${r.scopeWidenedPct} lin ${r.lineageIncompletePct} (${r.edgesNotInLineagePct}% edges) FA ${r.falseAcceptPerKm} m/km ret ${r.retentionPct}`);
}
console.log(JSON.stringify(checks));
if(!checks.fullConformsEverywhere)process.exitCode=1;
