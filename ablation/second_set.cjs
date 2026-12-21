'use strict';
/**
 * Shared helpers for the second set of additional tests (docs/RULES_ADDITIONAL_TESTS.md, D16-D27).
 *
 * buildRuns() is the run builder of ablation/worked_example.cjs (siteRuns) with every setting that
 * D17, D18 and D26 vary exposed as an option. With no option it returns the same lines, edges and
 * records as siteRuns; the drivers that use it check that against published values.
 */
const fs=require('node:fs');
const path=require('node:path');
const A=require('./reconstruct_ablation.cjs');
const {rasterizeDtm}=require('../real-data-audit/dist/src/terrain/ground/rasterizeDtm.js');
const {buildDtmGrid}=require('../real-data-audit/dist/src/terrain/ground/cellConfidence.js');
const {contoursAt}=require('../real-data-audit/dist/src/terrain/contour/contoursAt.js');
const {stitchContourSet}=require('../real-data-audit/dist/src/terrain/contour/stitchContours.js');
const ROOT=path.resolve(__dirname,'..');

const qkey=(x,y,q)=>`${Math.round(x/q)}:${Math.round(y/q)}`;
const ekey=(a,b,q)=>{const x=qkey(a[0],a[1],q),y=qkey(b[0],b[1],q);return x<y?`${x}|${y}`:`${y}|${x}`;};
const gradeAt=(c,cut)=>(!Number.isFinite(c)||c<cut[0])?'gap':c<cut[1]?'dashed':'solid';

/** Lines split where the display grade changes, for cut-offs [dashed, solid]. With [33, 66] this is
 *  A.splitFeatureRuns. */
function splitRuns(att,cut){
  const {vertices,edges}=att;if(!edges.length)return[];
  const g=i=>gradeAt(Math.min(vertices[i].confidence,vertices[i+1].confidence),cut);
  const out=[];let st=0,cur=g(0);
  for(let i=1;i<edges.length;i++){const n=g(i);if(n!==cur){out.push({vertices:vertices.slice(st,i+1),edges:edges.slice(st,i),grade:cur});st=i;cur=n;}}
  out.push({vertices:vertices.slice(st),edges:edges.slice(st),grade:cur});
  return out;
}

/**
 * Lines of one crop with per-edge records.
 *  o.dtmParams     parameters passed to the production buildDtmGrid (n_t, h, rho*, guard), or a function of the raster returning them
 *  o.confidence    (dtm, points, grid) -> replacement support field (0-100), applied before contouring
 *  o.intervalM     contour interval; default one cell
 *  o.cut           display-grade cut-offs [dashed, solid]; default [33, 66]
 *  o.whole         true: whole joined lines (a closed ring repeats its first vertex at the end); default: split at grade changes
 * Each edge: {support, typed:{M,I}, provenance, ids:[four cell indices of its block]}.
 */
function buildRuns(spec,o={}){
  const {points,grid}=A.loadDataset(spec);
  const raster=rasterizeDtm(points,new Uint8Array(points.length).fill(1),{grid,aggregation:'mean'});
  const params=typeof o.dtmParams==='function'?o.dtmParams(raster):o.dtmParams;
  const dtm=params?buildDtmGrid(raster,params):buildDtmGrid(raster);
  if(o.confidence)dtm.confidence=o.confidence(dtm,points,grid);
  const cs=contoursAt(dtm,{intervalM:o.intervalM??grid.cellSizeM});
  const metas=A.sourceBlocksForSegments(dtm,cs);
  const stitched=stitchContourSet(cs,grid.cellSizeM);
  const q=grid.cellSizeM*1e-3,cut=o.cut||[33,66],runs=[];
  for(let li=0;li<stitched.length;li++){
    const queues=A.buildEdgeQueues(cs.levels[li],metas[li],q,dtm);
    const cellQ=new Map(); // filled in the order buildEdgeQueues uses, so shift() pairs identically
    cs.levels[li].segments.forEach((s,i)=>{const k=ekey([s.x1,s.y1],[s.x2,s.y2],q);if(!cellQ.has(k))cellQ.set(k,[]);cellQ.get(k).push(metas[li][i].ids);});
    for(const poly of stitched[li].polylines){
      const att=A.attachEdges(poly,queues,q);
      att.edges.forEach((e,i)=>{const v=att.vertices;e.ids=cellQ.get(ekey([v[i].x,v[i].y],[v[i+1].x,v[i+1].y],q)).shift();});
      const parts=o.whole?[{vertices:att.vertices,edges:att.edges,grade:null,closed:att.closed}]:splitRuns(att,cut);
      for(const run of parts)if(run.vertices.length>=2)runs.push({...run,level:stitched[li].value});
    }
    for(const a of queues.values())if(a.length)throw Error(`${spec.id}: unused segment attribution`);
  }
  return {points,grid,dtm,raster,runs,tol:grid.cellSizeM};
}
/** buildRuns, or null when the crop yields no contour. */
function tryRuns(spec,o){try{return buildRuns(spec,o);}catch(e){if(/no contour|Cannot read/.test(String(e)))return null;throw e;}}

/** The 60 valid crops of D4 as dataset specs (1 m cells unless cell is given). */
function sampleSpecs(cell=1){
  const dir=path.join(ROOT,'prevalence','crops'),file=path.join(dir,'index.json');
  if(!fs.existsSync(file))return null;
  const st=JSON.parse(fs.readFileSync(file,'utf8')),rel=path.relative(path.join(ROOT,'real-data-audit','crops'),dir),out=[];
  for(const u of st.units){
    if(u.status!=='valid')continue;const a=u.attempts[u.attempts.length-1],c=typeof cell==='function'?cell(a):cell,n=Math.floor(100/c);
    out.push({id:a.id,label:a.id,unit:u.unit,groundReturns:a.groundReturns,file:path.join(rel,a.file),kind:'f32',offsetX:a.originX,offsetY:a.originY,
      grid:{originH1:a.originX,originH2:a.originY,cols:n,rows:n,cellSizeM:c}});
  }
  return out;
}

const edgeLen=(run,k)=>{const p=run.vertices[k],q=run.vertices[k+1];return Math.hypot(q.x-p.x,q.y-p.y);};
const provSet=e=>A.unionProv([e]);
/** Record of a set of edges: per-channel minimum over the edges that carry the channel, provenance union. */
function recordOf(edges){
  const m=edges.map(e=>e.typed.M).filter(x=>x!=null),i=edges.map(e=>e.typed.I).filter(x=>x!=null);
  return {M:m.length?Math.min(...m):null,I:i.length?Math.min(...i):null,prov:A.unionProv(edges)};
}
const passes=(rec,t)=>rec.M!=null&&rec.M>=t&&rec.prov.size===1&&rec.prov.has('M');
/** True when record a reports more support than b in a channel both carry. */
const promotedOver=(a,b)=>(a.M!=null&&b.M!=null&&a.M>b.M+1e-12)||(a.I!=null&&b.I!=null&&a.I>b.I+1e-12);

function xorshift32(seed){let s=seed>>>0;return()=>{s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296;};}
function mulberry32(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
function quant(v,q){if(!v.length)return null;const s=[...v].sort((a,b)=>a-b),h=(s.length-1)*q,lo=Math.floor(h);return s[lo]+(h-lo)*(s[Math.min(lo+1,s.length-1)]-s[lo]);}
const round=(x,d=2)=>x==null||!Number.isFinite(x)?null:Math.round(x*10**d)/10**d;
/** 95 % percentile interval of stat(resample) over whole-item bootstrap replicates. */
function bootstrap(items,stat,{reps=2000,seed=20261220,digits=2}={}){
  const rng=xorshift32(seed),vals=[];
  for(let b=0;b<reps;b++){const v=stat(items.map(()=>items[Math.floor(rng()*items.length)]));if(v!=null&&Number.isFinite(v))vals.push(v);}
  return {lo:round(quant(vals,.025),digits),hi:round(quant(vals,.975),digits),defined:vals.length};
}

/** Missing values as injected in D20 and D21: per edge, with probability p, the value of one channel
 *  that applies to it is dropped (one draw; a second draw chooses when both channels apply).
 *  Returns per edge null, 'M' or 'I'. */
function dropOneValue(edges,rng,p){
  return edges.map(e=>{
    if(rng()>=p)return null;
    const c=['M','I'].filter(k=>e.provenance===k||e.provenance==='X');
    return c.length===2?(rng()<0.5?'M':'I'):c[0];
  });
}

/* ---- blocks and footprints (D22) ---- */
/** Block (r, c): the square between the centres of cells (r,c), (r,c+1), (r+1,c+1), (r+1,c). */
const blockIds=(grid,r,c)=>[r*grid.cols+c,r*grid.cols+c+1,(r+1)*grid.cols+c+1,(r+1)*grid.cols+c];
const blockOfEdge=(grid,e)=>e.ids[0]; // index of its south-west cell identifies the block
function blockRecord(dtm,grid,b){
  const c=b%grid.cols,r=(b-c)/grid.cols,ids=blockIds(grid,r,c);
  if(ids.some(i=>dtm.coverage[i]===0||!Number.isFinite(dtm.z[i])))return null; // unsupported block
  const mv=ids.filter(i=>dtm.coverage[i]===2).map(i=>dtm.confidence[i]),iv=ids.filter(i=>dtm.coverage[i]===1).map(i=>dtm.confidence[i]);
  const prov=new Set();if(mv.length)prov.add('M');if(iv.length)prov.add('I');
  return {M:mv.length?Math.min(...mv):null,I:iv.length?Math.min(...iv):null,prov};
}
/** Blocks whose interior the chord p-q crosses (Liang-Barsky clipping; touching does not count). */
function footprint(grid,p,q){
  const L=grid.cellSizeM,ox=grid.originH1+L/2,oy=grid.originH2+L/2,EPS=1e-9,dx=q.x-p.x,dy=q.y-p.y,out=[];
  const c0=Math.max(0,Math.floor((Math.min(p.x,q.x)-ox)/L)),c1=Math.min(grid.cols-2,Math.floor((Math.max(p.x,q.x)-ox)/L));
  const r0=Math.max(0,Math.floor((Math.min(p.y,q.y)-oy)/L)),r1=Math.min(grid.rows-2,Math.floor((Math.max(p.y,q.y)-oy)/L));
  for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++){
    const x0=ox+c*L,y0=oy+r*L;let t0=0,t1=1,ok=true;
    for(const [d,lo,hi,o] of [[dx,x0,x0+L,p.x],[dy,y0,y0+L,p.y]]){
      if(Math.abs(d)<1e-15){if(o<=lo||o>=hi){ok=false;break;}continue;}
      let a=(lo-o)/d,b=(hi-o)/d;if(a>b)[a,b]=[b,a];t0=Math.max(t0,a);t1=Math.min(t1,b);
      if(t1-t0<=EPS){ok=false;break;}
    }
    if(ok)out.push(r*grid.cols+c);
  }
  return out;
}

/* ---- chords along a grid line and segments of zero length (amendment to D22 and D29) ---- */
/** Record of one cell {M, I, prov}; null when the cell has no supported elevation. */
function cellRecord(dtm,i){
  if(dtm.coverage[i]===0||!Number.isFinite(dtm.z[i]))return null;
  const m=dtm.coverage[i]===2;
  return {M:m?dtm.confidence[i]:null,I:m?null:dtm.confidence[i],prov:new Set([m?'M':'I'])};
}
/**
 * The cells under an output segment p-q that crosses no block interior by construction.
 *  {kind:'line', cells}: a chord of positive length along a line through a row or a column of cell centres; the cells are
 *                        the two at the ends of every grid edge with which the chord shares more than 1e-9 cell.
 *  {kind:'zero', cells}: a segment of zero length; the cells at the ends of the grid edge that holds its point, the one
 *                        cell whose centre the point is, or the four cells of its block.
 *  null: any other segment.
 */
function underLine(grid,p,q){
  const L=grid.cellSizeM,ox=grid.originH1+L/2,oy=grid.originH2+L/2,EPS=1e-9;
  const fx=v=>(v.x-ox)/L,fy=v=>(v.y-oy)/L,near=a=>{const k=Math.round(a);return Math.abs(a-k)<=EPS?k:null;};
  const inside=(r,c)=>r>=0&&r<grid.rows&&c>=0&&c<grid.cols,id=(r,c)=>r*grid.cols+c;
  if(p.x===q.x&&p.y===q.y){
    const kx=near(fx(p)),ky=near(fy(p)),cx=Math.floor(fx(p)),cy=Math.floor(fy(p)),cells=[];
    for(const r of ky!=null?[ky]:[cy,cy+1])for(const c of kx!=null?[kx]:[cx,cx+1])if(inside(r,c))cells.push(id(r,c));
    return {kind:'zero',cells};
  }
  const cells=new Set();
  for(const [f,g,cell] of [[fy,fx,(k,c)=>[k,c]],[fx,fy,(k,c)=>[c,k]]]){ // along a row of centres, then along a column
    const k=near(f(p));if(k==null||k!==near(f(q)))continue;
    const lo=Math.min(g(p),g(q)),hi=Math.max(g(p),g(q));
    for(let c=Math.floor(lo);c<=Math.floor(hi);c++)if(Math.min(hi,c+1)-Math.max(lo,c)>EPS)for(const cc of [c,c+1]){const [r,col]=cell(k,cc);if(inside(r,col))cells.add(id(r,col));}
    return {kind:'line',cells:[...cells]};
  }
  return null;
}

module.exports={ROOT,A,buildRuns,tryRuns,splitRuns,gradeAt,sampleSpecs,edgeLen,provSet,recordOf,passes,promotedOver,
  xorshift32,mulberry32,dropOneValue,quant,round,bootstrap,blockIds,blockOfEdge,blockRecord,footprint,cellRecord,underLine};
