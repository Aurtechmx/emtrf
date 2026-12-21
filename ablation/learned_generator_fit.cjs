#!/usr/bin/env node
'use strict';
/**
 * Fits a small coordinate-generating model to each line (rules: docs/RULES_ADDITIONAL_TESTS.md, D31).
 * Usage: node ablation/learned_generator_fit.cjs [results/feature_runs.json] [--one-thread]
 * Every line and seed is fitted on its own; they are spread over worker threads, which changes no result.
 *
 * A graph autoencoder on the path graph of a line, of the type described by Yan and Yang (2024,
 * doi:10.1080/15230406.2023.2218106): Chebyshev graph convolutions, average pooling, and a decoder that
 * writes new coordinates. Independent implementation; no code of the authors is used and their software
 * is not run. Gradients are derived by hand and checked against central differences on every run.
 * Only the four basic operations and square roots enter the fitted coordinates, so they do not depend on
 * the platform's mathematical library; logarithms are used for the reported loss alone.
 * Output: results/learned_generator_lines_r1.json; a JSON summary with times on standard output.
 */
const fs=require('node:fs');
const path=require('node:path');
const ROOT=path.resolve(__dirname,'..');

const SEED=20261221,SEEDS=[1,2,3],STEPS=3000,RATE=0.01,B1=0.9,B2=0.999,ADAM_EPS=1e-8;
const WIDTHS=[[2,14],[14,15],[15,16],[16,2]],TERMS=4,MIN_VERTICES=15,MIN_POOLED=8,EDGE_EPS=1e-4;

function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

// exp(x) from the basic operations: x = k ln 2 + r, a Taylor polynomial in r, and an exact power of two
const LN2_HI=0.693147180369123816490,LN2_LO=1.90821492927058770002e-10,POWERS=new Float64Array(2001);
POWERS[1000]=1;for(let k=1;k<=1000;k++){POWERS[1000+k]=POWERS[999+k]*2;POWERS[1000-k]=POWERS[1001-k]*0.5;}
function exponential(x){
  if(x>690)x=690;else if(x<-690)x=-690;
  const k=Math.floor(x/0.6931471805599453+0.5),r=(x-k*LN2_HI)-k*LN2_LO;
  let p=1;for(let i=14;i>=1;i--)p=1+r*p/i;
  return p*POWERS[1000+k];
}
const logistic=z=>1/(1+exponential(-z));

/** Blocks of consecutive vertices behind each output vertex: two pooling steps, each only if at least MIN_POOLED nodes remain. */
function blocksOf(n){
  let blocks=Array.from({length:n},(_,i)=>[i,i]);
  const pooled=[];
  for(let q=0;q<2;q++){
    const m=Math.ceil(blocks.length/2),apply=m>=MIN_POOLED;pooled.push(apply);
    if(apply)blocks=Array.from({length:m},(_,j)=>[blocks[2*j][0],blocks[Math.min(2*j+1,blocks.length-1)][1]]);
  }
  return {blocks,pooled};
}

/** Columns to..to+d of P become X times columns from..from+d, for X = -D^(-1/2) A D^(-1/2) of a path of n >= 3 nodes; P has w columns. */
const END=1/Math.sqrt(2);
function applyX(P,n,w,d,from,to){
  for(let i=0;i<n;i++){
    const a=i===0?0:i===1||i===n-1?END:0.5,c=i===n-1?0:i===0||i===n-2?END:0.5,r=i*w;
    for(let e=0;e<d;e++){
      let v=0;if(i>0)v+=a*P[r-w+from+e];if(i<n-1)v+=c*P[r+w+from+e];
      P[r+to+e]=-v;
    }
  }
}

/** A model for one line; X holds its n scaled vertices as x0,y0,x1,y1,... */
function model(X,n){
  const {blocks,pooled}=blocksOf(n),sizes=[n];
  for(const p of pooled)sizes.push(p?Math.ceil(sizes[sizes.length-1]/2):sizes[sizes.length-1]);
  const nodes=[sizes[0],sizes[1],sizes[2],sizes[2]],m=sizes[2]; // nodes of the four convolutions
  const W=WIDTHS.map(([d,c])=>new Float64Array(TERMS*d*c)),b=WIDTHS.map(([,c])=>new Float64Array(c));
  const gW=W.map(w=>new Float64Array(w.length)),gb=b.map(v=>new Float64Array(v.length));
  // per layer: F = [T_0 H | T_1 H | T_2 H | T_3 H], output Y, S = dLoss/dz, U = S W^T with two spare blocks for the backward recurrence
  const work=WIDTHS.map(([d,c],l)=>({F:new Float64Array(nodes[l]*TERMS*d),Y:new Float64Array(nodes[l]*c),S:new Float64Array(nodes[l]*c),
    U:new Float64Array(nodes[l]*(TERMS+3)*d),dH:new Float64Array(nodes[l]*d)}));
  const resize=Array.from({length:n},(_,i)=>{const pos=Math.min(m-1,Math.max(0,(i+0.5)*m/n-0.5)),lo=Math.floor(pos);return {lo,hi:Math.min(lo+1,m-1),f:pos-lo};});
  const area=V=>{const k=V.length/2;let s=0;for(let i=0;i<k;i++){const j=(i+1)%k;s+=V[2*i]*V[2*j+1]-V[2*j]*V[2*i+1];}return s;};
  const target=area(X),G=new Float64Array(2*m);

  function convolve(l,H){ // F and Y = logistic(sum_k T_k(X) H W_k + b)
    const [d,c]=WIDTHS[l],N=nodes[l],{F,Y}=work[l],Wl=W[l],bl=b[l],w=TERMS*d;
    for(let i=0;i<N;i++)for(let e=0;e<d;e++)F[i*w+e]=H[i*d+e];
    applyX(F,N,w,d,0,d);
    for(let k=2;k<TERMS;k++){applyX(F,N,w,d,(k-1)*d,k*d);for(let i=0;i<N;i++){const r=i*w+k*d;for(let e=0;e<d;e++)F[r+e]=2*F[r+e]-F[r+e-2*d];}}
    for(let i=0;i<N;i++){
      const o=i*c,r=i*w;for(let j=0;j<c;j++)Y[o+j]=bl[j];
      for(let q=0;q<w;q++){const v=F[r+q],u=q*c;for(let j=0;j<c;j++)Y[o+j]+=v*Wl[u+j];}
      for(let j=0;j<c;j++)Y[o+j]=logistic(Y[o+j]);
    }
    return Y;
  }
  function back(l,dY){ // gradients of layer l from dLoss/dY; returns dLoss/dH
    const [d,c]=WIDTHS[l],N=nodes[l],{F,Y,S,U,dH}=work[l],Wl=W[l],g=gW[l],h=gb[l],w=TERMS*d;
    g.fill(0);h.fill(0);
    for(let i=0;i<N;i++){
      const o=i*c,r=i*w;for(let j=0;j<c;j++){S[o+j]=dY[o+j]*Y[o+j]*(1-Y[o+j]);h[j]+=S[o+j];}
      for(let q=0;q<w;q++){const v=F[r+q],u=q*c;for(let j=0;j<c;j++)g[u+j]+=v*S[o+j];}
    }
    if(l===0)return null;
    const W7=(TERMS+3)*d,A=TERMS*d,B=A+d,C=B+d; // blocks of U: four terms, then the recurrence's current, previous and product
    for(let i=0;i<N;i++){const o=i*c,r=i*W7;for(let q=0;q<w;q++){const u=q*c;let v=0;for(let j=0;j<c;j++)v+=S[o+j]*Wl[u+j];U[r+q]=v;}
      for(let e=0;e<d;e++){U[r+A+e]=U[r+(TERMS-1)*d+e];U[r+B+e]=0;}}
    // sum_k T_k(X) U_k by Clenshaw's recurrence (X is symmetric)
    for(let k=TERMS-2;k>=1;k--){applyX(U,N,W7,d,A,C);for(let i=0;i<N;i++){const r=i*W7;for(let e=0;e<d;e++){const v=U[r+k*d+e]+2*U[r+C+e]-U[r+B+e];U[r+B+e]=U[r+A+e];U[r+A+e]=v;}}}
    applyX(U,N,W7,d,A,C);for(let i=0;i<N;i++){const r=i*W7;for(let e=0;e<d;e++)dH[i*d+e]=U[r+e]+U[r+C+e]-U[r+B+e];}
    return dH;
  }
  const poolDown=(H,N,c)=>{const M=Math.ceil(N/2),o=new Float64Array(M*c);for(let i=0;i<M;i++)for(let j=0;j<c;j++)o[i*c+j]=2*i+1<N?(H[2*i*c+j]+H[(2*i+1)*c+j])/2:H[2*i*c+j];return o;};
  const poolBack=(D,N,c)=>{const o=new Float64Array(N*c);for(let i=0;i<N;i++){const p=i>>1,s=2*p+1<N?2:1;for(let j=0;j<c;j++)o[i*c+j]=D[p*c+j]/s;}return o;};
  function forward(){
    let H=convolve(0,X);if(pooled[0])H=poolDown(H,nodes[0],14);
    H=convolve(1,H);if(pooled[1])H=poolDown(H,nodes[1],15);
    return convolve(3,convolve(2,H));
  }
  function loss(){
    const y=forward();let s=0;
    for(let i=0;i<n;i++){const {lo,hi,f}=resize[i];for(let a=0;a<2;a++){const p=(1-f)*y[2*lo+a]+f*y[2*hi+a],x=X[2*i+a];s-=(x>0?x*Math.log(p):0)+(x<1?(1-x)*Math.log(1-p):0);}}
    s+=Math.abs(area(y)-target);
    for(let i=1;i<m-1;i++){const ax=y[2*i-2]-y[2*i],ay=y[2*i-1]-y[2*i+1],cx=y[2*i+2]-y[2*i],cy=y[2*i+3]-y[2*i+1];
      const co=(ax*cx+ay*cy)/(Math.sqrt(ax*ax+ay*ay+EDGE_EPS)*Math.sqrt(cx*cx+cy*cy+EDGE_EPS));if(co>0)s+=co;}
    return s;
  }
  function gradient(){ // fills gW and gb
    const y=forward();G.fill(0);
    for(let i=0;i<n;i++){const {lo,hi,f}=resize[i];for(let a=0;a<2;a++){const p=(1-f)*y[2*lo+a]+f*y[2*hi+a],g=(p-X[2*i+a])/(p*(1-p));G[2*lo+a]+=(1-f)*g;G[2*hi+a]+=f*g;}}
    const e=area(y)-target,sg=e>0?1:e<0?-1:0;
    for(let i=0;i<m;i++){const q=(i+1)%m,r=(i+m-1)%m;G[2*i]+=sg*(y[2*q+1]-y[2*r+1]);G[2*i+1]+=sg*(y[2*r]-y[2*q]);}
    for(let i=1;i<m-1;i++){
      const ax=y[2*i-2]-y[2*i],ay=y[2*i-1]-y[2*i+1],cx=y[2*i+2]-y[2*i],cy=y[2*i+3]-y[2*i+1],na=ax*ax+ay*ay+EDGE_EPS,nc=cx*cx+cy*cy+EDGE_EPS;
      const inv=1/(Math.sqrt(na)*Math.sqrt(nc)),co=(ax*cx+ay*cy)*inv;if(!(co>0))continue;
      const gax=cx*inv-co*ax/na,gay=cy*inv-co*ay/na,gcx=ax*inv-co*cx/nc,gcy=ay*inv-co*cy/nc;
      G[2*i-2]+=gax;G[2*i-1]+=gay;G[2*i+2]+=gcx;G[2*i+3]+=gcy;G[2*i]-=gax+gcx;G[2*i+1]-=gay+gcy;
    }
    let D=back(2,back(3,G));if(pooled[1])D=poolBack(D,nodes[1],15);
    D=back(1,D);if(pooled[0])D=poolBack(D,nodes[0],14);
    back(0,D);
  }
  return {m,blocks,W,b,gW,gb,forward,loss,gradient};
}
const parameters=M=>[0,1,2,3].flatMap(l=>[[M.W[l],M.gW[l]],[M.b[l],M.gb[l]]]);
function initialise(M,rand){for(const w of M.W)for(let q=0;q<w.length;q++)w[q]=rand()-0.5;for(const v of M.b)v.fill(0);}

function fit(vertices,seed){
  const xs=vertices.map(v=>v[0]),ys=vertices.map(v=>v[1]),x0=Math.min(...xs),y0=Math.min(...ys),sx=Math.max(...xs)-x0,sy=Math.max(...ys)-y0,n=vertices.length;
  if(!(sx>0&&sy>0))throw new Error('a line has no extent along one axis');
  const X=new Float64Array(2*n);for(let i=0;i<n;i++){X[2*i]=(xs[i]-x0)/sx;X[2*i+1]=(ys[i]-y0)/sy;}
  const M=model(X,n);initialise(M,mulberry32(seed));
  const P=parameters(M),m1=P.map(([p])=>new Float64Array(p.length)),m2=P.map(([p])=>new Float64Array(p.length)),first=M.loss();
  let p1=1,p2=1;
  for(let t=1;t<=STEPS;t++){
    M.gradient();p1*=B1;p2*=B2;const rate=RATE*Math.sqrt(1-p2)/(1-p1);
    for(let a=0;a<P.length;a++){const [p,g]=P[a],u=m1[a],v=m2[a];
      for(let q=0;q<p.length;q++){u[q]=B1*u[q]+(1-B1)*g[q];v[q]=B2*v[q]+(1-B2)*g[q]*g[q];p[q]-=rate*u[q]/(Math.sqrt(v[q])+ADAM_EPS);}}
  }
  const last=M.loss(),y=M.forward(),r6=v=>Math.round(v*1e6)/1e6;
  const xy=Array.from({length:M.m},(_,j)=>[r6(y[2*j]*sx+x0),r6(y[2*j+1]*sy+y0)]);
  xy[0]=vertices[0].slice(0,2);xy[M.m-1]=vertices[n-1].slice(0,2);
  return {xy,first,last,blocks:M.blocks};
}

/** Largest relative difference between hand-derived and central-difference directional derivatives. */
function checkGradient(){
  const rand=mulberry32(SEED);let worst=0,count=0;
  for(const n of [15,29,48]){
    const X=new Float64Array(2*n);for(let q=0;q<2*n;q++)X[q]=rand();
    const M=model(X,n);initialise(M,rand);const P=parameters(M);
    for(let d=0;d<6;d++){
      const dir=P.map(([p])=>Float64Array.from(p,()=>2*rand()-1)),h=1e-6;
      M.gradient();let exact=0;P.forEach(([,g],a)=>{for(let q=0;q<g.length;q++)exact+=g[q]*dir[a][q];});
      const move=s=>P.forEach(([p],a)=>{for(let q=0;q<p.length;q++)p[q]+=s*dir[a][q];}),saved=P.map(([p])=>Float64Array.from(p));
      const restore=()=>P.forEach(([p],a)=>p.set(saved[a]));
      move(h);const up=M.loss();restore();move(-h);const down=M.loss();restore();
      worst=Math.max(worst,Math.abs((up-down)/(2*h)-exact)/Math.abs(exact));count++;
    }
  }
  return {directions:count,largestRelativeDifference:worst};
}

const W_=require('node:worker_threads'),os=require('node:os');
if(!W_.isMainThread&&W_.workerData&&W_.workerData.fitLines){
  for(const {id,vertices,seed} of W_.workerData.tasks){const t0=process.hrtime.bigint(),f=fit(vertices,seed);W_.parentPort.postMessage({id,...f,ms:Number(process.hrtime.bigint()-t0)/1e6});}
}
async function fitAll(tasks,workers){
  const share=Array.from({length:workers},()=>({cost:0,tasks:[]}));
  for(const t of [...tasks].sort((p,q)=>q.vertices.length-p.vertices.length||p.id-q.id)){const w=share.reduce((p,q)=>q.cost<p.cost?q:p);w.cost+=t.vertices.length;w.tasks.push(t);}
  const done=new Array(tasks.length);
  await Promise.all(share.filter(w=>w.tasks.length).map(w=>new Promise((ok,no)=>{const k=new W_.Worker(__filename,{workerData:{fitLines:true,tasks:w.tasks}});
    k.on('message',r=>{done[r.id]=r;});k.on('error',no);k.on('exit',c=>c?no(new Error('worker stopped with code '+c)):ok());})));
  return done;
}

async function main(){
  const args=process.argv.slice(2),one=args.includes('--one-thread'),file=args.find(v=>!v.startsWith('--'))||path.join(ROOT,'results','feature_runs.json');
  const sites=JSON.parse(fs.readFileSync(file,'utf8')),gradient=checkGradient(),lines=[],tasks=[];
  for(const site of sites)site.runs.forEach((run,index)=>{const V=run.vertices;if(V.length<MIN_VERTICES)return;
    lines.push({site:site.label,line:index,closed:V[0][0]===V[V.length-1][0]&&V[0][1]===V[V.length-1][1],sourceVertices:V.length});
    for(const s of SEEDS)tasks.push({id:tasks.length,vertices:V.map(v=>v.slice(0,2)),seed:SEED+s});});
  const fits=await fitAll(tasks,one?1:Math.max(1,Math.min(8,Math.floor(os.availableParallelism()/2))));
  lines.forEach((l,i)=>{const own=SEEDS.map((_,k)=>fits[i*SEEDS.length+k]);l.outputVertices=own[0].xy.length;l.blocks=own[0].blocks;
    l.fits=own.map((f,k)=>({seed:SEED+SEEDS[k],lossFirst:Math.round(f.first*1e4)/1e4,lossFinal:Math.round(f.last*1e4)/1e4,xy:f.xy}));});
  const ms=sites.map(site=>({site:site.label,fitMs:SEEDS.map((_,k)=>Math.round(lines.reduce((t,l,i)=>l.site===site.label?t+fits[i*SEEDS.length+k].ms:t,0)))}));
  const finite=lines.every(l=>l.fits.every(f=>f.xy.every(p=>p.every(Number.isFinite))&&Number.isFinite(f.lossFinal)));
  const passes=gradient.largestRelativeDifference<1e-5&&finite;
  const head={driver:'fitted output of a coordinate-generating model, one model per line',rules:'docs/RULES_ADDITIONAL_TESTS.md, D31',
    scope:'independent implementation of a graph autoencoder of the type of Yan and Yang (2024); not the published software and not its results',
    model:{widths:WIDTHS,chebyshevTerms:TERMS,poolingKeepsAtLeast:MIN_POOLED,steps:STEPS,step:RATE,seeds:SEEDS.map(s=>SEED+s)},
    unit:'metres; coordinates to six decimals, the two ends as in the source; blocks give the first and last source vertex behind each output vertex',
    checks:{gradientAgreesWithCentralDifferences:gradient.largestRelativeDifference<1e-5,gradientDirections:gradient.directions,everyCoordinateIsFinite:finite}};
  fs.writeFileSync(path.join(ROOT,'results','learned_generator_lines_r1.json'),JSON.stringify(head,null,1).slice(0,-2)+',\n "lines": [\n'+lines.map(l=>'  '+JSON.stringify(l)).join(',\n')+'\n ]\n}\n');
  console.log(JSON.stringify({lines:lines.length,gradient,finite,times:ms}));
  if(!passes)process.exitCode=1;
}
if(W_.isMainThread&&require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={blocksOf,exponential,checkGradient};
