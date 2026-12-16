// Renders N questions of every geometry generator with the app's real CSS and looks for picture defects.
const fs=require('fs');const {chromium}=require('/opt/npm-tools/node_modules/playwright');
const [,,src,css,N='60',outdir='aud',theme='dark']=process.argv;
(async()=>{const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});const p=await b.newPage({viewport:{width:1500,height:1200}});
const html=fs.readFileSync(css,'utf8');const style=html.match(/<style>([\s\S]*?)<\/style>/)[1]+(fs.existsSync('src/geo.css')?fs.readFileSync('src/geo.css','utf8'):'');
await p.setContent(`<!doctype html><html data-theme="${theme}"><head><style>${style}</style></head><body><div id="r" style="width:760px"></div><script>${fs.readFileSync(src,'utf8').replace(/<\/script>/g,'<\\/script>')};window.GEO=GEO;</script></body></html>`);
const res=await p.evaluate(N=>{const R=document.getElementById('r');const out={};const samples={};
 const seenC=new Set();const fns=[];for(const set of Object.keys(GEO.SETS))for(const c of GEO.concepts(set))if(!seenC.has(c)){seenC.add(c);fns.push({name:c,f:()=>GEO.gen(set,c)});}
 const segd=(px,py,a,b)=>{const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy;let t=l?((px-a.x)*dx+(py-a.y)*dy)/l:0;t=Math.max(0,Math.min(1,t));return Math.hypot(px-a.x-t*dx,py-a.y-t*dy);};
 for(const fn of fns){const o=out[fn.name]={n:0,nodia:0};const add=(k,q)=>{o[k]=(o[k]||0)+1;(samples[fn.name+':'+k]=samples[fn.name+':'+k]||[]).length<2&&samples[fn.name+':'+k].push(q.diagram+'<div>'+(q.prompt||q.stepsIntro||'')+'</div>');};
 for(let i=0;i<N;i++){const q=fn.f();o.n++;const txt=JSON.stringify([q.prompt,q.steps,q.explain]);if(/[+−] 0\)|undefined|NaN/.test(txt+(q.diagram||'')))add('plus0/NaN',q);
  if(!q.diagram){o.nodia++;continue;}R.innerHTML='<div class="display">'+q.diagram+'</div>';const s=R.querySelector('svg');const vb=s.viewBox.baseVal;const sc=s.getScreenCTM().a;
  const T=[...s.querySelectorAll('text')].map(t=>{const b=t.getBBox();return {s:t.textContent,c:t.getAttribute('class'),x0:b.x+1,y0:b.y+b.height*.18,x1:b.x+b.width-1,y1:b.y+b.height*.82,px:parseFloat(getComputedStyle(t).fontSize)*sc};});
  for(const t of T){if(t.x0<vb.x||t.y0<vb.y||t.x1>vb.x+vb.width||t.y1>vb.y+vb.height)add('text clipped',q);if(t.px<13)add('text under 13px',q);if(t.px>30)add('text over 30px',q);}
  for(let a=0;a<T.length;a++)for(let c=a+1;c<T.length;c++){const A=T[a],C=T[c];if(A.x0<C.x1&&C.x0<A.x1&&A.y0<C.y1&&C.y0<A.y1)add('text on text',q);}
  const paths=[...s.querySelectorAll('path')];let hit={};
  for(const t of T)for(const pa of paths){const L=pa.getTotalLength();const k=pa.getAttribute('class').split(' ')[0];for(let d=0;d<=L;d+=2.5){const pt=pa.getPointAtLength(d);if(pt.x>t.x0&&pt.x<t.x1&&pt.y>t.y0&&pt.y<t.y1){hit[t.c+' over '+k]=1;break;}}}
  for(const k in hit)add(k,q);
 }}return {out,samples};},+N);
fs.mkdirSync(outdir,{recursive:true});fs.writeFileSync(outdir+'/summary.json',JSON.stringify(res.out,null,1));
let tot=0,bad=0;for(const [k,v] of Object.entries(res.out)){tot+=v.n;if(Object.keys(v).length>2||v.nodia){bad++;console.log(k.padEnd(28),JSON.stringify(v));}}console.log('pictures',tot,'types',Object.keys(res.out).length,'types with a defect',bad);
await p.setContent(`<!doctype html><html data-theme="${theme}"><head><style>${style} body{padding:10px} .g{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;font-size:13px}.g>div{border:1px solid var(--line);padding:6px}</style></head><body><div class="g">${Object.entries(res.samples).map(([k,v])=>`<div><b>${k}</b><div class="display">${v[0]}</div></div>`).join('')}</div></body></html>`);
await p.screenshot({path:outdir+'/defects.png',fullPage:true});await b.close();})();
