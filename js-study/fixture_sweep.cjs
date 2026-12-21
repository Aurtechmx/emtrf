#!/usr/bin/env node
'use strict';
/**
 * Adversarial fixtures swept over run length, position and tolerance
 * (rules: docs/RULES_ADDITIONAL_TESTS.md, D19).
 * Usage: node js-study/fixture_sweep.cjs
 * The base line, the generator and the two simplifiers are those of Methods S1
 * (js-study/experiments/source-arc-stress/stressBenchmark.ts). Output: results/fixture_sweep_r1.json
 */
const fs=require('node:fs');
const path=require('node:path');
const {evidenceConstrainedDouglasPeuckerTyped:ecdp}=require('./reference/compiled/evidenceConstrainedGeneralizeTyped.js');
const CH='raw-measured-support';

function mulberry32(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
/** makePolyline of S1; weak=false stops before the random weak vertices are written. */
function makePolyline(seed,n=64,weak=true){
  const rnd=mulberry32(seed),amp=0.01+0.18*rnd(),freq=0.7+2.3*rnd(),phase=6.283185307*rnd(),verts=[];
  for(let i=0;i<n;i++){
    const x=i/(n-1)*10,y=amp*Math.sin(freq*x+phase)+0.005*(rnd()-0.5),s=0.78+0.2*rnd();
    verts.push({x,y,state:'measured',provenance:['measured'],support:{[CH]:s}});
  }
  if(weak){const dips=1+Math.floor(4*rnd());for(let k=0;k<dips;k++){const i=2+Math.floor((n-4)*rnd());verts[i]={...verts[i],support:{[CH]:0.08+0.42*rnd()}};}}
  return verts;
}
function perp(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,len2=dx*dx+dy*dy;if(len2<=1e-24)return Math.hypot(p.x-a.x,p.y-a.y);
  const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/len2));return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy));}
function dp(v,a,b,tol){if(b<=a+1)return[a,b];let idx=-1,max=-1;for(let i=a+1;i<b;i++){const d=perp(v[i],v[a],v[b]);if(d>max){max=d;idx=i;}}
  if(max>tol&&idx>a){const l=dp(v,a,idx,tol),r=dp(v,idx,b,tol);return[...l.slice(0,-1),...r];}return[a,b];}
const sup=(v,i)=>v[i].support[CH];
function arcMin(v,a,b){let m=Infinity;for(let i=a;i<=b;i++){const s=sup(v,i);if(s!=null)m=Math.min(m,s);}return m;}

/** First index of a run of len vertices centred at fraction p of the vertex range, kept strictly between the ends. */
const runStart=(n,len,p)=>Math.min(n-1-len,Math.max(1,Math.round(p*(n-1)-(len-1)/2)));

const RUNS=[1,2,4,8,16,32],POS=[0.1,0.3,0.5,0.7,0.9],TOLS=[0.02,0.05,0.10,0.20,0.40],N=500;
const GAPS=[1,2,4,8],GAP_TOLS=[0.05,0.10,0.25];
const round=(x,d=4)=>Math.round(x*10**d)/10**d;

// generator check: the S1 fixtures with their random weak vertices, at tolerance 0.10
let s1Seg=0,s1Prom=0;
for(let s=1;s<=2000;s++){const v=makePolyline(0xC0FFEE+s),keep=dp(v,0,v.length-1,0.10);
  for(let j=0;j<keep.length-1;j++){s1Seg++;if(Math.min(sup(v,keep[j]),sup(v,keep[j+1]))-arcMin(v,keep[j],keep[j+1])>1e-12)s1Prom++;}}

const rows=[];let ecPromotions=0,ecGeometry=0;
RUNS.forEach((r,ri)=>POS.forEach((p,pi)=>{
  const cell=ri*POS.length+pi,lines=[];
  for(let s=1;s<=N;s++){
    const v=makePolyline(0xC0FFEE+s,64,false),rnd=mulberry32(0xFEED00+1000*cell+s),st=runStart(64,r,p),weak=[];
    for(let i=st;i<st+r;i++){v[i]={...v[i],support:{[CH]:0.08+0.42*rnd()}};weak.push(i);}
    lines.push({v,weak});
  }
  for(const tol of TOLS){
    const o={runLength:r,position:p,firstWeakVertex:runStart(64,r,p),tolerance:tol,lines:N,segments:0,promotedSegments:0,weakVertices:0,weakHidden:0,linesAllWeakHidden:0,largestPromotion:0,
      retainedVertices:0,ecdpPromotions:0,ecdpGeometryDifferences:0};
    for(const {v,weak} of lines){
      const keep=dp(v,0,v.length-1,tol);o.retainedVertices+=keep.length;let hidden=0;
      for(let j=0;j<keep.length-1;j++){
        const a=keep[j],b=keep[j+1],ep=Math.min(sup(v,a),sup(v,b)),d=ep-arcMin(v,a,b);o.segments++;
        if(d>1e-12){o.promotedSegments++;o.largestPromotion=Math.max(o.largestPromotion,d);}
        for(const i of weak)if(i>a&&i<b&&ep>sup(v,i)+1e-12)hidden++;
      }
      o.weakVertices+=weak.length;o.weakHidden+=hidden;if(hidden===weak.length)o.linesAllWeakHidden++;
      const e=ecdp(v,tol);
      for(const sg of e.segments)if(sg.support[CH]-arcMin(v,sg.sourceStart,sg.sourceEnd)>1e-12)o.ecdpPromotions++;
      if(e.retainedIndices.length!==keep.length||e.retainedIndices.some((x,i)=>x!==keep[i]))o.ecdpGeometryDifferences++;
    }
    o.promotedPct=round(100*o.promotedSegments/o.segments,1);o.weakHiddenPct=round(100*o.weakHidden/o.weakVertices,1);o.linesAllWeakHiddenPct=round(100*o.linesAllWeakHidden/N,1);
    o.largestPromotion=round(o.largestPromotion);o.meanRetainedVertices=round(o.retainedVertices/N,2);delete o.retainedVertices;
    ecPromotions+=o.ecdpPromotions;ecGeometry+=o.ecdpGeometryDifferences;rows.push(o);
  }
}));

const gapRows=[];let ecOverUnsupported=0;
for(const g of GAPS)for(const p of POS){
  const st=runStart(48,g,p),lines=[];
  for(let s=1;s<=N;s++){const v=makePolyline(0xBAD5EED+s,48);for(let i=st;i<st+g;i++)v[i]={...v[i],state:'unsupported',provenance:[],support:{}};lines.push(v);}
  for(const tol of GAP_TOLS){
    const o={unsupportedVertices:g,position:p,firstUnsupportedVertex:st,tolerance:tol,lines:N,dpLinesOverUnsupported:0,ecdpLinesOverUnsupported:0};
    for(const v of lines){
      const inside=(a,b)=>{for(let i=st;i<st+g;i++)if(a<i&&b>i)return true;return false;};
      const keep=dp(v,0,v.length-1,tol);let d=false;for(let j=0;j<keep.length-1;j++)if(inside(keep[j],keep[j+1]))d=true;if(d)o.dpLinesOverUnsupported++;
      if(ecdp(v,tol).segments.some(sg=>inside(sg.sourceStart,sg.sourceEnd)))o.ecdpLinesOverUnsupported++;
    }
    o.dpLinesOverUnsupportedPct=round(100*o.dpLinesOverUnsupported/N,1);ecOverUnsupported+=o.ecdpLinesOverUnsupported;gapRows.push(o);
  }
}
const checks={s1GeneratorReproduced:s1Prom===7678&&s1Seg===9469,ecdpNoPromotion:ecPromotions===0,ecdpGeometryEqualsDp:ecGeometry===0,ecdpNoSegmentOverUnsupported:ecOverUnsupported===0};
const out={driver:'adversarial fixtures swept over run length, position and tolerance',rules:'docs/RULES_ADDITIONAL_TESTS.md, D19',
  design:{baseLine:'S1 line, seed 0xC0FFEE + s, s = 1..500, no random weak vertices; 64 vertices',weakRun:'r consecutive vertices, first index min(n-1-r, max(1, round(p(n-1) - (r-1)/2)))',
    weakSupport:'0.08 + 0.42 u, mulberry32(0xFEED00 + 1000 cell + s), cell = 5 i_r + i_p from zero',runLengths:RUNS,positions:POS,tolerances:TOLS,
    gap:'S1 gap line, seed 0xBAD5EED + s, s = 1..500, 48 vertices; g consecutive unsupported vertices',gapLengths:GAPS,gapTolerances:GAP_TOLS},
  s1Check:{tolerance:0.10,segments:s1Seg,promoted:s1Prom},checks,weakRunSweep:rows,gapSweep:gapRows};
fs.writeFileSync(path.join(__dirname,'..','results','fixture_sweep_r1.json'),JSON.stringify(out,null,1)+'\n');
console.log(JSON.stringify({s1:out.s1Check,...checks}));
if(!Object.values(checks).every(Boolean))process.exitCode=1;
