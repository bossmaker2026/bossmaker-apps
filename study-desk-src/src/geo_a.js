/* ===================== GEOMETRY v2.3 =====================
   Drawing engine rebuilt. Every picture:
   - is computed from coordinates, scaled to one standard size, with one text size;
   - places each label by testing positions against every line, mark and other label;
   - is scored: if any label touches anything, the question is thrown away and redrawn (see clean()).
   Every question type now has a picture. Proofs show the table filling in line by line. */
const GEO = (() => {
  const pick=a=>a[Math.floor(Math.random()*a.length)], rand=(a,b)=>Math.floor(Math.random()*(b-a+1))+a;
  const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
  const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const D=Math.PI/180;
  // No H (clashes with "HL"), no I/O/Q (look like 1/0).
  const POOL='ABCDEFGJKLMNPRSTUVWXYZ'.split('');
  const L=k=>shuffle(POOL).slice(0,k);
  // ---------- vectors ----------
  const V=(x,y)=>({x,y}), add=(a,b)=>V(a.x+b.x,a.y+b.y), sub=(a,b)=>V(a.x-b.x,a.y-b.y), mul=(a,k)=>V(a.x*k,a.y*k);
  const len=a=>Math.hypot(a.x,a.y), unit=a=>{const l=len(a)||1;return V(a.x/l,a.y/l);}, perp=a=>V(-a.y,a.x), dot=(a,b)=>a.x*b.x+a.y*b.y;
  const rot=(p,t)=>V(p.x*Math.cos(t)-p.y*Math.sin(t),p.x*Math.sin(t)+p.y*Math.cos(t));
  const angAt=(v,p,q)=>{const a=unit(sub(p,v)),b=unit(sub(q,v));return Math.acos(Math.max(-1,Math.min(1,dot(a,b))))/D;};
  const lerp=(a,b,t)=>V(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t);

  // ---------- figure builder ----------
  let PEN=0; // defects in the picture(s) drawn since the last reset; clean() only accepts 0
  function Fig(){
    const P={},segs=[],polys=[],marks=[],texts=[],measured=[],names=[];
    const f={P,segs,polys,marks,texts,measured,names,box:[340,190],
      pt(n,p,label=true){P[n]={x:p.x,y:p.y,label,dot:false};return f;},
      dot(...ns){ns.forEach(n=>P[n].dot=true);return f;},
      seg(a,b,cls='e'){segs.push({a,b,cls});return f;},
      ray(a,b,ext=26,cls='e'){segs.push({a,b,cls,ext});return f;},
      line(a,b,ext=26,cls='e'){segs.push({a,b,cls,ext,both:true});return f;},
      poly(ns,cls){polys.push({ns,cls});ns.forEach((n,i)=>segs.push({a:n,b:ns[(i+1)%ns.length],cls:'',hidden:true}));return f;},
      tick(a,b,k){marks.push({t:'tick',a,b,k});return f;},
      arc(a,v,b,k){marks.push({t:'arc',a,v,b,k});return f;},
      right(a,v,b){marks.push({t:'right',a,v,b});return f;},
      arrow(a,b,k){marks.push({t:'arrow',a,b,k});return f;},
      angText(a,v,b,str){texts.push({t:'ang',a,v,b,str});return f;},
      segText(a,b,str){texts.push({t:'seg',a,b,str});return f;},
      num(a,v,b,str){texts.push({t:'num',a,v,b,str});return f;},
      lineName(end,other,str){names.push({end,other,str});return f;},
      measure(a,v,b,val){measured.push({a,v,b,val});return f;},
      turn(deg){Object.keys(P).forEach(n=>{const q=rot(P[n],deg*D);P[n].x=q.x;P[n].y=q.y;});return f;},
    };
    return f;
  }
  // conservative glyph widths (bold sans), so a fallback font cannot cause an overlap
  const GW=c=>/[0-9x?]/.test(c)?.58:/[()]/.test(c)?.36:c===' '?.27:/[+−=]/.test(c)?.6:c==='°'?.42:/[MW]/.test(c)?.92:/[A-Z]/.test(c)?.72:.58;
  const FS={lb:19,vt:17,nm:17,ln:18};
  const tw=(s,fs)=>[...s].reduce((a,c)=>a+GW(c),0)*fs;
  const boxAt=(p,s,fs,pad=0)=>{const w=tw(s,fs)/2+pad,h=fs*.37+pad;return {x0:p.x-w,x1:p.x+w,y0:p.y-h,y1:p.y+h};};
  const over=(a,b)=>a.x0<b.x1&&b.x0<a.x1&&a.y0<b.y1&&b.y0<a.y1;
  function segHitsBox(a,b,B){let t0=0,t1=1;const dx=b.x-a.x,dy=b.y-a.y;for(const [p,q] of [[-dx,a.x-B.x0],[dx,B.x1-a.x],[-dy,a.y-B.y0],[dy,B.y1-a.y]]){if(Math.abs(p)<1e-9){if(q<0)return false;}else{const r=q/p;if(p<0){if(r>t1)return false;if(r>t0)t0=r;}else{if(r<t0)return false;if(r<t1)t1=r;}}}return true;}
  function render(f,aria){
    // 1. scale the geometry into the standard box, so every figure and every label has the same size on screen
    const names=Object.keys(f.P);const X=names.map(n=>f.P[n].x),Y=names.map(n=>f.P[n].y);const x0=Math.min(...X),y0=Math.min(...Y),gw=Math.max(...X)-x0||1,gh=Math.max(...Y)-y0||1;
    const k=Math.min(f.box[0]/gw,f.box[1]/gh);const P={};names.forEach(n=>P[n]=V((f.P[n].x-x0)*k,(f.P[n].y-y0)*k));
    const cen=mul(names.reduce((s,n)=>add(s,P[n]),V(0,0)),1/names.length);
    let out='';const obs=[],bb=[];const grow=p=>bb.push(p);const F=n=>n.toFixed(1);const path=(cls,pts,close)=>`<path class="${cls}" d="M${pts.map(p=>F(p.x)+' '+F(p.y)).join(' L')}${close?' Z':''}"/>`;
    const block=(a,b)=>obs.push([a,b]);
    names.forEach(n=>grow(P[n]));
    f.polys.forEach(pg=>{out+=path('e '+pg.cls,pg.ns.map(n=>P[n]),true);pg.ns.forEach((n,i)=>block(P[n],P[pg.ns[(i+1)%pg.ns.length]]));});
    const head=(tip,u,cls)=>{const n=perp(u),w1=add(sub(tip,mul(u,9)),mul(n,5)),w2=sub(sub(tip,mul(u,9)),mul(n,5));block(w1,tip);block(w2,tip);return path(cls.replace(/ d2?\b/,'')+' hd',[w1,tip,w2]);};
    f.segs.filter(s=>!s.hidden).forEach(s=>{let a=P[s.a],b=P[s.b];const u=unit(sub(b,a));if(s.ext){b=add(b,mul(u,s.ext));if(s.both)a=sub(a,mul(u,s.ext));}grow(a);grow(b);block(a,b);out+=path(s.cls||'e',[a,b]);if(s.ext){out+=head(b,u,s.cls||'e');if(s.both)out+=head(a,mul(u,-1),s.cls||'e');}});
    // arc radius at a vertex: outside any right-angle mark, inside the shorter side
    const arcAt={};
    f.marks.forEach(m=>{
      if(m.t==='tick'){const a=P[m.a],b=P[m.b],u=unit(sub(b,a)),n=perp(u),mid=lerp(a,b,.5);for(let i=0;i<m.k;i++){const o=add(mid,mul(u,(i-(m.k-1)/2)*6));const p=add(o,mul(n,7.5)),q=sub(o,mul(n,7.5));out+=path('tk',[p,q]);block(p,q);}}
      if(m.t==='arc'){const v=P[m.v],a=P[m.a],b=P[m.b];const a1=Math.atan2(a.y-v.y,a.x-v.x),a2=Math.atan2(b.y-v.y,b.x-v.x);let d=a2-a1;while(d<=-Math.PI)d+=2*Math.PI;while(d>Math.PI)d-=2*Math.PI;const short=Math.min(len(sub(a,v)),len(sub(b,v)));const r0=Math.max(17,Math.min(24,.24*short));for(let i=0;i<m.k;i++){const r=r0+i*5;const at=t=>add(v,V(r*Math.cos(a1+d*t),r*Math.sin(a1+d*t)));const s=at(0),e=at(1);out+=`<path class="ar" d="M${F(s.x)} ${F(s.y)} A${r} ${r} 0 0 ${d>0?1:0} ${F(e.x)} ${F(e.y)}"/>`;for(let t=0;t<8;t++)block(at(t/8),at((t+1)/8));}
        if(f.marks.some(o=>o!==m&&o.t==='arc'&&o.v===m.v&&o.k===m.k)){const am=a1+d*.5,ra=r0-5,rb=r0+(m.k-1)*5+5;const pt=r=>add(v,V(r*Math.cos(am),r*Math.sin(am)));out+=path('ar',[pt(ra),pt(rb)]);block(pt(ra),pt(rb));}// equal halves: one tick on each arc
        arcAt[m.v]=Math.max(arcAt[m.v]||0,r0+(m.k-1)*5);}
      if(m.t==='right'){const v=P[m.v],u1=unit(sub(P[m.a],v)),u2=unit(sub(P[m.b],v)),s=13;const p1=add(v,mul(u1,s)),p2=add(p1,mul(u2,s)),p3=add(v,mul(u2,s));out+=path('ar',[p1,p2,p3]);block(p1,p2);block(p2,p3);}
      if(m.t==='arrow'){const a=P[m.a],b=P[m.b],u=unit(sub(b,a)),n=perp(u),mid=lerp(a,b,m.at||.5);for(let i=0;i<m.k;i++){const tip=add(mid,mul(u,i*8+5));const w1=add(sub(tip,mul(u,9)),mul(n,6)),w2=sub(sub(tip,mul(u,9)),mul(n,6));out+=path('pa',[w1,tip,w2]);block(w1,tip);block(w2,tip);}}
    });
    names.filter(n=>f.P[n].dot).forEach(n=>{const p=P[n];out+=`<circle class="dt" cx="${F(p.x)}" cy="${F(p.y)}" r="3.6"/>`;});
    // 2. label placement: try positions, keep the cheapest one that touches nothing
    const placed=[];
    const hits=B=>{let h=0;for(const [a,b] of obs)if(segHitsBox(a,b,B))h++;for(const q of placed)if(over(B,q))h+=3;return h;};
    const put=(cands,s,fs,cls,attr='')=>{let best=null;for(const c of cands){const B=boxAt(c.p,s,fs,3.5);const h=hits(B);const score=h*1000+c.w;if(!best||score<best.score)best={p:c.p,B,h,score};if(h===0&&c.w<=0)break;}
      if(!best){PEN++;return;}PEN+=best.h;placed.push(best.B);grow(V(best.B.x0,best.B.y0));grow(V(best.B.x1,best.B.y1));out+=`<text class="${cls}" x="${F(best.p.x)}" y="${F(best.p.y+fs*.355)}" text-anchor="middle"${attr}>${esc(s)}</text>`;};
    const inAngle=(v,a,b,opt)=>{const ua=unit(sub(a,v)),ub=unit(sub(b,v));const th=angAt(v,a,b);const a1=Math.atan2(ua.y,ua.x);let d=Math.atan2(ub.y,ub.x)-a1;while(d<=-Math.PI)d+=2*Math.PI;while(d>Math.PI)d-=2*Math.PI;void th;const out=[];
      for(let r=opt.r0;r<=opt.r1;r+=3)for(const fr of [.5,.42,.58,.34,.66]){const t=a1+d*fr;const p=add(v,V(r*Math.cos(t),r*Math.sin(t)));
        if(opt.cap&&cross(v,p,a,b))continue; // never jump past the opposite side
        out.push({p,w:(r-opt.r0)*.6+Math.abs(fr-.5)*60});}return out;};
    const cross=(p,q,a,b)=>{const o=(u,v,w)=>(v.x-u.x)*(w.y-u.y)-(v.y-u.y)*(w.x-u.x);return o(p,q,a)*o(p,q,b)<0&&o(a,b,p)*o(a,b,q)<0;};
    f.texts.filter(t=>t.t!=='seg').sort((a,b)=>b.str.length-a.str.length).forEach(t=>{const v=P[t.v],a=P[t.a],b=P[t.b];const num=t.t==='num';const poly=f.polys.some(pg=>pg.ns.includes(t.a)&&pg.ns.includes(t.v)&&pg.ns.includes(t.b));
      put(inAngle(v,a,b,{r0:num?20:Math.max(24,(arcAt[t.v]||0)+12),r1:num?46:poly?150:130,cap:poly}),t.str,num?FS.nm:FS.vt,num?'nm':'vt');});
    f.texts.filter(t=>t.t==='seg').forEach(t=>{const a=P[t.a],b=P[t.b],u=unit(sub(b,a));let n=perp(u);const pg=f.polys.find(g=>g.ns.includes(t.a)&&g.ns.includes(t.b));const c=pg?mul(pg.ns.reduce((s,m)=>add(s,P[m]),V(0,0)),1/pg.ns.length):add(lerp(a,b,.5),V(0,1));if(dot(n,sub(lerp(a,b,.5),c))<0)n=mul(n,-1);
      const ext=Math.abs(n.x)*tw(t.str,FS.vt)/2+Math.abs(n.y)*FS.vt*.37;const cs=[];for(const tt of [.5,.42,.58,.35,.65])for(const o of [13,16,20,25])cs.push({p:add(lerp(a,b,tt),mul(n,ext+o)),w:(o-13)+Math.abs(tt-.5)*80});put(cs,t.str,FS.vt,'vt');});
    f.names.forEach(t=>{const e=P[t.end],u=unit(sub(e,P[t.other]));const cs=[];for(const r of [14,18,22,28])for(const da of [0,.5,-.5,1,-1,1.5,-1.5])cs.push({p:add(e,mul(rot(u,da),r+8)),w:r+Math.abs(da)*8});put(cs,t.str,FS.ln,'ln');});
    names.filter(n=>f.P[n].label).forEach(n=>{const p=P[n];let d=V(0,0),first=null,through=false;f.segs.forEach(s=>{let o=null;if(s.a===n)o=s.b;else if(s.b===n)o=s.a;if(o){const u=unit(sub(P[o],p));d=sub(d,u);if(!first)first=u;if(s.ext&&(s.both||s.b===n)){d=add(d,u);through=true;}}});
      if(len(d)<.35||through){d=first?perp(first):V(0,-1);if(dot(d,sub(p,cen))<-1e-6)d=mul(d,-1);}
      const base=Math.atan2(d.y,d.x);const cs=[];for(const r of [17,20,24,29,34])for(let i=0;i<24;i++){const da=(i%2?-1:1)*Math.ceil(i/2)*15*D;cs.push({p:add(p,V(r*Math.cos(base+da),r*Math.sin(base+da))),w:(r-17)*1.2+Math.abs(da)*14});}
      put(cs,n,FS.lb,'lb',` data-v="${esc(n)}"`);});
    // 3. one fixed scale: the view box is never smaller than the standard width, so small figures are not blown up
    const xs=bb.map(p=>p.x),ys=bb.map(p=>p.y);const bx0=Math.min(...xs)-8,by0=Math.min(...ys)-8,bw=Math.max(...xs)-bx0+8,bh=Math.max(...ys)-by0+8;const W=Math.max(bw,f.box[0]+80),H=bh;
    return `<svg class="gfig" viewBox="${F(bx0-(W-bw)/2)} ${F(by0)} ${F(W)} ${F(H)}" style="max-width:${Math.round(W*1.12)}px" role="img" aria-label="${esc(aria)}">${out}</svg>`;
  }
  const meta=f=>({pts:Object.fromEntries(Object.entries(f.P).map(([k,v])=>[k,[Math.round(v.x*100)/100,Math.round(v.y*100)/100]])),labels:Object.keys(f.P).filter(n=>f.P[n].label),marks:f.marks,measured:f.measured.map(m=>({drawn:angAt(f.P[m.v],f.P[m.a],f.P[m.b]),val:m.val,at:m.a+m.v+m.b}))});
  // Redraw until the picture has zero defects. 400 tries is far more than any type needs (measured: under 30).
  function clean(make){let best=null,bp=1e9;for(let t=0;t<400;t++){PEN=0;const q=make();if(!q)continue;if(PEN<bp){bp=PEN;best=q;}if(bp===0)break;}if(best&&typeof best==='object')best.pen=bp;return best;}

  // ---------- triangles ----------
  function triAngles(A,B,base=190){const C=180-A-B;const s=base*Math.sin(B*D)/Math.sin(C*D);return [V(0,0),V(base,0),V(s*Math.cos(A*D),-s*Math.sin(A*D))];}
  function scaleneAngles(){for(let t=0;t<200;t++){const A=rand(38,92),B=rand(38,92),C=180-A-B;const s=[A,B,C].sort((x,y)=>x-y);if(C>=38&&C<=100&&s[1]-s[0]>=9&&s[2]-s[1]>=9&&![A,B,C].some(x=>Math.abs(x-90)<6))return [A,B,C];}return [50,61,69];}
  const place=(pts,dx,dy)=>pts.map(p=>V(p.x+dx,p.y+dy));
  const bbox=pts=>({x0:Math.min(...pts.map(p=>p.x)),x1:Math.max(...pts.map(p=>p.x)),y0:Math.min(...pts.map(p=>p.y)),y1:Math.max(...pts.map(p=>p.y))});
  const rigid=(pts,{reflect,theta})=>pts.map(p=>rot(reflect?V(-p.x,p.y):p,theta));
  function pairLayout(t1,t2){const b1=bbox(t1);const p1=place(t1,-b1.x0,-b1.y0);const B1=bbox(p1);const b2=bbox(t2);const p2=place(t2,B1.x1+80-b2.x0,(B1.y1-B1.y0)/2-(b2.y1-b2.y0)/2-b2.y0);return [p1,p2];}
  // second copy: rotated and/or reflected so position never gives away the match
  function twoTriangles(angs,opts={}){const [A,B]=angs;let t1=rotTri(triAngles(A,B),rand(-12,12));let t2=opts.t2||triAngles(A,B,190*(opts.scale||1));t2=rigid(t2,{reflect:opts.reflect??Math.random()<.5,theta:(opts.theta??pick([rand(35,150),rand(200,320),rand(-25,25)+180]))*D});return pairLayout(t1,t2);}
  const rotTri=(t,deg)=>t.map(p=>rot(p,deg*D));

  // marks on a pair: spec = [{s:[i,j],k},{a:i,k},{r:i}] applied to both triangles with same vertex indices
  function markPair(f,na,nb,spec){spec.forEach(m=>{[na,nb].forEach(n=>{if(m.s)f.tick(n[m.s[0]],n[m.s[1]],m.k);if(m.a!=null){const o=[0,1,2].filter(x=>x!==m.a);f.arc(n[o[0]],n[m.a],n[o[1]],m.k);}if(m.r!=null){const o=[0,1,2].filter(x=>x!==m.r);f.right(n[o[0]],n[m.r],n[o[1]]);}});});}
  function pairFig(na,nb,t1,t2,spec=[]){const f=Fig();f.box=[500,185];na.forEach((n,i)=>f.pt(n,t1[i]));nb.forEach((n,i)=>f.pt(n,t2[i]));f.poly(na,'f1');f.poly(nb,'f2');markPair(f,na,nb,spec);return f;}
  const tname=(n,ord=[0,1,2])=>'△'+ord.map(i=>n[i]).join('');
  const sname=(n,i,j)=>n[i]+n[j];
  const aname=(n,i)=>'∠'+n[i];
  const tilt=()=>pick([0,0,rand(-28,28),rand(-28,28),180+rand(-20,20)]); // figures are not always sitting on their base

  // question factory. notes = {option text: why that choice is wrong}
  const Q=(o)=>Object.assign({type:'choice',distractors:[],hint:o.why},o,{answer:String(o.answer),distractors:(o.distractors||[]).map(String)});
  const NONE='Not enough information';
  const EX=(m,c)=>`${m===1?'':m}x${c===0?'':(c<0?' − ':' + ')+Math.abs(c)}`;
