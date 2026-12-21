#!/usr/bin/env node
'use strict';
/**
 * From the whole-line audit to the alternative-method comparison
 * (rules: docs/RULES_ADDITIONAL_TESTS.md, D26).
 * Usage: node ablation/audit_to_comparison.cjs
 * The whole-line audit of the four crops and the DP row of the alternative-method comparison differ in
 * four settings. All sixteen combinations are run, and the path that changes one setting at a time. The
 * last setting changes three things at once (where a closed ring starts, whether two-vertex lines are
 * kept, and the split at display-grade changes); by the amendment to D26 the path takes them one by one.
 * Output: results/audit_to_comparison_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const S=require('./second_set.cjs');
const {A}=S;

const SETTINGS=[
  {key:'scoring',audit:'vertex support, channels pooled',comparison:'per edge and per channel'},
  {key:'distance',audit:'to the segment',comparison:'to the unbounded line'},
  {key:'interval',audit:'0.5 m',comparison:'one cell'},
  {key:'unit',audit:'whole joined lines',comparison:'split at display-grade changes'},
];
function segDistance(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,len2=dx*dx+dy*dy;if(len2===0)return Math.hypot(p.x-a.x,p.y-a.y);
  const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/len2));return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy));}
function dpSegment(points,eps,base=0){
  if(points.length<=2)return points.map((_,i)=>base+i);let md=-1,idx=-1;
  for(let i=1;i<points.length-1;i++){const d=segDistance(points[i],points[0],points.at(-1));if(d>md){md=d;idx=i;}}
  if(md>eps&&idx>0){const l=dpSegment(points.slice(0,idx+1),eps,base),r=dpSegment(points.slice(idx),eps,base+idx);return l.slice(0,-1).concat(r);}
  return [base,base+points.length-1];
}
/** A closed ring opened at its lexicographically smallest vertex, as the audit does. */
function openAtSmallest(run){
  if(!run.closed)return run;
  const n=run.edges.length,v=run.vertices.slice(0,n);let k=0;
  for(let i=1;i<n;i++)if(v[i].x<v[k].x||(v[i].x===v[k].x&&v[i].y<v[k].y))k=i;
  const vertices=v.slice(k).concat(v.slice(0,k));vertices.push({...vertices[0]});
  return {...run,vertices,edges:run.edges.slice(k).concat(run.edges.slice(0,k))};
}
const built=new Map(); // one build per crop, interval and line unit
function score(spec,c){ // c: {scoring, distance, interval, unit}, each 'audit' or 'comparison'; ringsAsBuilt and keepShort only with whole joined lines
  const whole=c.unit==='audit',key=`${spec.id}|${c.interval}|${c.unit}`;
  if(!built.has(key))built.set(key,S.buildRuns(spec,{intervalM:c.interval==='audit'?0.5:undefined,whole}));
  const R=built.get(key);
  const o={lines:0,sourceVertices:0,retainedVertices:0,segments:0,promoted:0};
  for(let run of R.runs){
    if(whole){if(!c.ringsAsBuilt)run=openAtSmallest(run);if(!c.keepShort&&run.vertices.length<=2)continue;}
    const keep=(c.distance==='audit'?dpSegment:A.dpIndices)(run.vertices,R.tol);
    o.lines++;o.sourceVertices+=run.vertices.length;o.retainedVertices+=keep.length;
    for(let j=0;j<keep.length-1;j++){
      const a=keep[j],b=keep[j+1];o.segments++;
      if(c.scoring==='audit'){let m=Infinity;for(let k=a;k<=b;k++)m=Math.min(m,run.vertices[k].confidence);if(Math.min(run.vertices[a].confidence,run.vertices[b].confidence)>m)o.promoted++;}
      else if(S.promotedOver(S.recordOf([run.edges[a],run.edges[b-1]]),S.recordOf(run.edges.slice(a,b))))o.promoted++;
    }
  }
  o.promotedPct=S.round(100*o.promoted/o.segments,1);o.vertexReductionPct=S.round(100*(1-o.retainedVertices/o.sourceVertices),1);
  return o;
}
const combos=[];
for(let m=0;m<16;m++){const c={};SETTINGS.forEach((s,i)=>{c[s.key]=(m>>i)&1?'comparison':'audit';});combos.push(c);}
const label=c=>SETTINGS.map(s=>c[s.key]==='audit'?'a':'c').join('');
const sites=A.DATASETS.map(spec=>{
  const rows=combos.map(c=>({combination:label(c),...c,...score(spec,c)}));
  const by=Object.fromEntries(rows.map(r=>[r.combination,r])),step=(name,k,r)=>({step:name,combination:k,
    lines:r.lines,segments:r.segments,promoted:r.promoted,promotedPct:r.promotedPct,vertexReductionPct:r.vertexReductionPct});
  const named=i=>`${SETTINGS[i].key}: ${SETTINGS[i].comparison}`,late={scoring:'comparison',distance:'comparison',interval:'comparison',unit:'audit',ringsAsBuilt:true};
  return {site:spec.label,cellSizeM:built.get(`${spec.id}|audit|audit`).tol,rows,path:[step('the audit','aaaa',by.aaaa),step(named(0),'caaa',by.caaa),step(named(1),'ccaa',by.ccaa),step(named(2),'ccca',by.ccca),
    step('closed rings start where the line builder starts them','ccca, rings as built',score(spec,late)),
    step('two-vertex lines kept','ccca, rings as built, two-vertex lines kept',score(spec,{...late,keepShort:true})),step(named(3),'cccc',by.cccc)]};
});
const AUDIT=[[20,152],[7,344],[6,152],[9,175]],COMPARISON=[[20,82],[11,172],[12,54],[8,186]];
const checks={firstReproducesAudit:sites.every((s,i)=>s.rows[0].promoted===AUDIT[i][0]&&s.rows[0].segments===AUDIT[i][1]),
  lastReproducesComparison:sites.every((s,i)=>s.rows[15].promoted===COMPARISON[i][0]&&s.rows[15].segments===COMPARISON[i][1])};
fs.writeFileSync(path.join(S.ROOT,'results','audit_to_comparison_r1.json'),JSON.stringify({driver:'from the whole-line audit to the alternative-method comparison',rules:'docs/RULES_ADDITIONAL_TESTS.md, D26',
  settings:SETTINGS,combinationLabel:'one letter per setting in the order scoring, distance, interval, unit: a = as the audit, c = as the comparison',checks,sites},null,1)+'\n');
for(const s of sites){console.log(s.site);for(const p of s.path)console.log(`  ${p.step.padEnd(54)} lines ${String(p.lines).padStart(3)} promoted ${String(p.promoted).padStart(2)}/${String(p.segments).padStart(3)} = ${p.promotedPct}%  reduction ${p.vertexReductionPct}%`);
  console.log('  all sixteen: '+s.rows.map(r=>`${r.combination} ${r.promoted}/${r.segments}`).join('; '));}
console.log(JSON.stringify(checks));
if(!Object.values(checks).every(Boolean))process.exitCode=1;
