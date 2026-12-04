#!/usr/bin/env python3
"""Crea el photobook (libro que se hojea) de una galería de SIETE.ZERO.
Uso:  python3 crear_photobook.py <id-de-galeria>   (desde la carpeta del sitio)
Lee galerias.json y las miniaturas galerias/<carpeta>/t/NNN.jpg; escribe galerias/<carpeta>/libro/index.html
"""
import json,sys,os,html
from PIL import Image
FOTOGRAFOS={"alessandro-basoni":"Alessandro Basoni","julissa-macias":"Julissa Macias","arturo-mena":"Arturo Mena"}
FRASES={}  # slug -> frase corta (opcional)
CSS='''<style>
:root{--bg:#0b0b0a;--fg:#f2efe8;--mut:#8a8780;--acc:#ff3b1f;--gold:#c9a96a;--paper:#f3efe6;--ink:#1c1a16;--ink-mut:#6f6b62;--line:#2a2823;--display:'Cormorant Garamond',Georgia,serif;--sans:Archivo,Helvetica,Arial,sans-serif;--mono:'Space Mono',ui-monospace,monospace;color-scheme:dark}
*{box-sizing:border-box;margin:0}html,body{height:100%}
body{background:var(--bg);color:var(--fg);font-family:var(--sans);overflow:hidden;padding:0 max(16px,env(safe-area-inset-left,0px))}
a{color:inherit;text-decoration:none}
.app{height:100%;display:flex;flex-direction:column;align-items:center}
header{width:100%;max-width:1200px;display:flex;justify-content:space-between;align-items:center;gap:12px;padding-block:calc(14px + env(safe-area-inset-top,0px)) 8px}
header b{font-weight:900;letter-spacing:-.02em;font-size:18px}
.mono{font-family:var(--mono);font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--mut)}
.top{display:flex;gap:8px;align-items:center}
.tb{border:1px solid var(--fg);padding:9px 14px;font:800 12px var(--sans);letter-spacing:.04em;text-transform:uppercase;background:none;color:var(--fg);cursor:pointer}
.tb:hover{background:var(--fg);color:#0a0a0a}
#stage{flex:1;width:100%;display:flex;align-items:center;justify-content:center;min-height:0}
#win{position:relative;perspective:2600px}#win.single{overflow:hidden}
#book{position:absolute;top:0;left:0;transition:transform .9s cubic-bezier(.3,.1,.2,1)}
.leaf{position:absolute;top:0;left:50%;width:50%;height:100%;transform-origin:left center;transform-style:preserve-3d;transition:transform .9s cubic-bezier(.3,.1,.2,1)}
.face{position:absolute;inset:0;backface-visibility:hidden;-webkit-backface-visibility:hidden;overflow:hidden;background:var(--paper);color:var(--ink)}
.face.back{transform:rotateY(180deg)}
.face::after{content:"";position:absolute;inset:0;pointer-events:none}
.face.front::after{background:linear-gradient(90deg,rgba(0,0,0,.28),rgba(0,0,0,.06) 4%,transparent 9%)}
.face.back::after{background:linear-gradient(270deg,rgba(0,0,0,.28),rgba(0,0,0,.06) 4%,transparent 9%)}
#book::before{content:"";position:absolute;inset:0;box-shadow:0 30px 60px -20px rgba(0,0,0,.9);pointer-events:none}
.pg{position:absolute;inset:0}
.ph{position:absolute;background:center/cover no-repeat}.full{inset:0}
.shade{position:absolute;left:0;right:0;bottom:0;height:45%;background:linear-gradient(0deg,rgba(10,10,10,.85),transparent)}
.eyebrow{font-family:var(--sans);font-size:max(.36em,10px);letter-spacing:.2em;text-transform:uppercase;color:var(--gold)}
.disp{font-family:var(--display);font-style:italic;font-weight:500;line-height:1}
.pn{position:absolute;bottom:.55em;font-family:var(--mono);font-size:max(.26em,9px);letter-spacing:.12em;color:var(--ink-mut)}
.pn.r{right:1.1em}.pn.l{left:1.1em}.pn.lt{color:rgba(242,239,232,.8);text-shadow:0 1px 4px rgba(0,0,0,.6)}
.center{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:.5em;height:100%;padding:1.4em}
.rule{width:2em;height:.05em;background:var(--gold)}.dark{background:#0b0b0a;color:var(--fg)}
.fi{position:absolute;left:1.6em;right:1.6em;top:50%;transform:translateY(-50%)}
.fi div.row{display:flex;justify-content:space-between;gap:1em;border-top:1px solid #d9d3c4;padding:.55em 0;font-size:max(.42em,10px)}
.fi .row span:first-child{color:var(--ink-mut);text-transform:uppercase;letter-spacing:.14em;font-size:.85em}
.fi .row b{font-weight:800;text-align:right}
nav{display:flex;align-items:center;gap:18px;padding-block:12px calc(18px + env(safe-area-inset-bottom,0px))}
.nb{width:44px;height:44px;border-radius:50%;border:1px solid var(--line);background:transparent;color:var(--fg);font-size:20px;cursor:pointer}
.nb:disabled{opacity:.3;cursor:default}
.tb{white-space:nowrap}@media(max-width:600px){header>.mono{display:none}}
#toast{position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:var(--fg);color:#0a0a0a;padding:10px 16px;font-weight:800;font-size:13px;opacity:0;transition:opacity .3s;pointer-events:none;z-index:9}
#toast.on{opacity:1}
</style>'''
JS='''<script>
(()=>{
const win=document.getElementById('win'),book=document.getElementById('book');
const leaves=[...book.querySelectorAll('.leaf')],N=leaves.length,TOTAL=N*2;
let single=false,pw=0,busy=false;
const pos=()=>{const a=[];if(single){a.push([0,'R']);for(let i=1;i<=N;i++){a.push([i,'L']);if(i<N)a.push([i,'R'])}}else for(let i=0;i<=N;i++)a.push([i,null]);return a};
let P=pos(),k=0;
function layout(){
  const st=document.getElementById('stage').getBoundingClientRect();
  const aw=st.width,ah=st.height-8;single=aw<720;
  pw=Math.floor(single?Math.min(aw,ah*4/3):Math.min(aw/2,ah*4/3));
  const ph=Math.round(pw*.75);
  win.classList.toggle('single',single);
  win.style.width=(single?pw:pw*2)+'px';win.style.height=ph+'px';
  book.style.width=pw*2+'px';book.style.height=ph+'px';book.style.fontSize=(pw/22)+'px';
  const old=P[k];P=pos();
  k=P.findIndex(p=>p[0]===old[0]&&(p[1]===null||old[1]===null?true:p[1]===old[1]));if(k<0)k=0;
  render(true);
}
function render(instant){
  const [c,s]=P[k];
  [book,...leaves].forEach(el=>el.style.transitionDuration=instant?'0s':'');
  leaves.forEach((l,i)=>{if(Math.abs(i-c)<=3)l.querySelectorAll('[data-bg]').forEach(e=>{e.style.backgroundImage='url('+e.dataset.bg+')';e.removeAttribute('data-bg')});l.style.transform=i<c?'rotateY(-180deg)':'rotateY(0deg)';l.style.visibility=(i>=c-2&&i<=c+1)||l.dataset.moving?'visible':'hidden';if(!l.dataset.moving)l.style.zIndex=i<c?i+1:N-i+N});
  let tx;if(single)tx=s==='R'?-pw:0;else tx=c===0?-pw/2:c===N?pw/2:0;
  book.style.transform='translateX('+tx+'px)';
  const lbl=document.getElementById('lbl');
  if(single){const n=c===0?1:s==='L'?c*2:c*2+1;lbl.textContent=n===1?'Portada':n===TOTAL?'Contraportada':'Página '+n+' de '+TOTAL}
  else lbl.textContent=c===0?'Portada':c===N?'Contraportada':'Páginas '+(c*2)+'–'+(c*2+1)+' de '+TOTAL;
  document.getElementById('prev').disabled=k===0;document.getElementById('next').disabled=k===P.length-1;
  if(instant)requestAnimationFrame(()=>requestAnimationFrame(()=>[book,...leaves].forEach(el=>el.style.transitionDuration='')));
}
function go(d){
  const nk=k+d;if(nk<0||nk>=P.length||busy)return;
  const a=P[k][0],b=P[nk][0];
  if(a!==b){const i=Math.min(a,b),l=leaves[i];l.dataset.moving=1;l.style.zIndex=999;busy=true;setTimeout(()=>{delete l.dataset.moving;busy=false;render()},900)}
  k=nk;render();
}
document.getElementById('next').onclick=()=>go(1);
document.getElementById('prev').onclick=()=>go(-1);
document.addEventListener('keydown',e=>{if(e.key==='ArrowRight')go(1);if(e.key==='ArrowLeft')go(-1)});
let sx=null;
win.addEventListener('pointerdown',e=>{sx=e.clientX});
win.addEventListener('pointerup',e=>{if(sx===null)return;const dx=e.clientX-sx;sx=null;
  if(Math.abs(dx)>40){go(dx<0?1:-1);return}
  const r=win.getBoundingClientRect();go(e.clientX-r.left>r.width/2?1:-1)});
window.addEventListener('resize',layout);
const toast=m=>{const t=document.getElementById('toast');t.textContent=m;t.classList.add('on');setTimeout(()=>t.classList.remove('on'),2600)};
document.getElementById('share').onclick=async()=>{
  const d={title:document.title,text:'Mira este photobook de SIETE.ZERO',url:location.href};
  if(navigator.share){try{await navigator.share(d)}catch(e){}}
  else{try{await navigator.clipboard.writeText(location.href);toast('Enlace copiado')}catch(e){toast('Copia el enlace de la barra del navegador')}}
};
layout();
})();
</script>'''
def esc(s):return html.escape(str(s),quote=True)
def build(gid):
    g=[x for x in json.load(open('galerias.json',encoding='utf-8')) if x['id']==gid][0]
    base=g['url'].rstrip('/')
    N=g['fotos']
    slug=g['fotografo'];nombre=FOTOGRAFOS.get(slug,slug.replace('-',' ').title())
    titulo=g.get('evento') or g['titulo']
    R={}
    for i in range(1,N+1):
        im=Image.open('%s/t/%03d.jpg'%(base,i));R[i]=im.width/im.height
    # orden: se conserva el orden de la galería, pero dentro de bloques de 6 se agrupan por orientación
    seq=[]
    for j in range(1,N+1,6):
        blk=list(range(j,min(j+6,N+1)));seq+=sorted(blk,key=lambda i:(R[i]<1,i))
    PW,PH,GAP=20.2,13.9,.5   # área útil de la página en em (página = 22 x 16.5 em)
    # --- motor de acomodo: árboles H (fila) / V (columna) con medidas reales de cada foto ---
    def wh(node,h):
        t=node[0]
        if t=='L':return h*R[node[1]]
        if t=='H':return sum(wh(c,h) for c in node[1])+GAP*(len(node[1])-1)
        lo,hi=0.0,200.0                       # V: buscar el ancho cuyo alto total es h
        for _ in range(40):
            m=(lo+hi)/2
            if hw(node,m)>h:hi=m
            else:lo=m
        return lo
    def hw(node,w):
        t=node[0]
        if t=='L':return w/R[node[1]]
        if t=='V':return sum(hw(c,w) for c in node[1])+GAP*(len(node[1])-1)
        lo,hi=0.0,200.0
        for _ in range(40):
            m=(lo+hi)/2
            if wh(node,m)>w:hi=m
            else:lo=m
        return lo
    def fit(node):
        h=PH if wh(node,PH)<=PW else hw(node,PW)
        return wh(node,h),h
    def place(node,x,y,w,h,out):
        t=node[0]
        if t=='L':out.append((node[1],x,y,w,h));return
        if t=='H':
            cx=x
            for c in node[1]:
                cw=wh(c,h);place(c,cx,y,cw,h,out);cx+=cw+GAP
        else:
            cy=y
            for c in node[1]:
                ch=hw(c,w);place(c,x,cy,w,ch,out);cy+=ch+GAP
    def options(ids):
        L=[('L',i) for i in ids];k=len(ids)
        if k==1:return [L[0]]
        if k==2:return [('H',L),('V',L)]
        return [('H',L),('V',L),('H',[L[0],('V',L[1:])]),('H',[('V',L[:2]),L[2]]),('V',[L[0],('H',L[1:])]),('V',[('H',L[:2]),L[2]])]
    def best(ids):
        bestv=None
        for node in options(ids):
            w,h=fit(node);cov=sum(R[i]*0+1 for i in ids)*0
            area=0;out=[];place(node,0,0,w,h,out)
            area=sum(o[3]*o[4] for o in out)/(PW*PH)
            if bestv is None or area>bestv[0]:bestv=(area,node,w,h)
        return bestv
    LAMBDA=.22
    INF=1e9;cost=[INF]*(N+1);prev=[None]*(N+1);cost[0]=0;choice={}
    for i in range(N):
        for k in (1,2,3):
            if i+k>N:break
            ids=seq[i:i+k];b=best(ids);c=cost[i]+(1-b[0])+LAMBDA
            if c<cost[i+k]:cost[i+k]=c;prev[i+k]=i;choice[i+k]=b+(ids,)
    groups=[];j=N
    while j>0:groups.append(choice[j]);j=prev[j]
    groups.reverse()
    def mk(g):
        area,node,w,h,ids=g
        def f(n):
            out=[];place(node,(PW-w)/2+.9,(PH-h)/2+.9,w,h,out)
            boxes=''.join('<div class="ph" data-bg="../f/%03d.jpg" style="left:%.3fem;top:%.3fem;width:%.3fem;height:%.3fem"></div>'%(i,x,y,ww,hh) for i,x,y,ww,hh in out)
            return '<div class="pg">%s<span class="pn %s">%d</span></div>'%(boxes,'r' if n%2 else 'l',n)
        return f
    content=[mk(g) for g in groups]
    U=lambda i:'../f/%03d.jpg'%i
    fecha=g.get('fecha','');lugar=g.get('lugar','');part=g.get('participantes','')
    meta=' · '.join(x for x in [nombre,fecha,lugar] if x)
    cover='<div class="pg"><div class="ph full" data-bg="%s"></div><div class="shade" style="height:55%%"></div><div style="position:absolute;left:1.6em;bottom:1.5em;right:1.6em"><div class="eyebrow">Photobook · SIETE.ZERO</div><div class="disp" style="font-size:2.6em;margin:.12em 0 .18em;color:var(--fg)">%s</div><div style="display:flex;justify-content:space-between;align-items:baseline;font-size:max(.42em,10px);color:#d8d5ce"><span>%s</span><b style="color:var(--fg);font-weight:900">SIETE.ZERO</b></div></div></div>'%(U(g.get('portada_n',1)),esc(titulo),esc(meta))
    rows=[('Galería',g['titulo'])]
    if g.get('evento'):rows=[('Evento',g['evento'])]
    for k_,v in [('Lugar',lugar),('Fecha',fecha),('Participantes',part)]:
        if v:rows.append((k_,v))
    rows+=[('Fotógrafo',nombre),('Fotos',str(N))]
    ficha='<div class="pg"><div class="fi"><div class="eyebrow" style="color:var(--ink-mut);margin-bottom:.5em">Ficha</div><div class="disp" style="font-size:1.5em;margin-bottom:.5em">%s</div>%s</div><span class="pn l">2</span></div>'%(esc(titulo),''.join('<div class="row"><span>%s</span><b>%s</b></div>'%(esc(a),esc(b)) for a,b in rows))
    ini=''.join(w[0] for w in nombre.split()[:2]).upper()
    frase=FRASES.get(slug,'')
    apend='<div class="pg center dark"><div class="eyebrow">Sobre el fotógrafo</div><div class="disp" style="font-size:3.6em;color:var(--gold);opacity:.5">%s</div><div style="font-weight:900;font-size:1.4em;letter-spacing:-.02em">%s</div><div class="rule"></div><div style="font-size:max(.4em,10px);color:#d8d5ce;max-width:22em;line-height:1.55">%s</div></div>'%(ini,esc(nombre),esc(frase or 'Fotógrafo de SIETE.ZERO'))
    gracias='<div class="pg center"><div class="eyebrow" style="color:var(--ink-mut)">Gracias</div><div class="disp" style="font-size:1.5em">Por ser parte de este momento</div><div class="rule"></div></div>'
    brand='<div class="pg center dark"><div style="font-weight:900;font-size:1.5em;letter-spacing:-.03em">SIETE.ZERO</div><div style="width:2em;height:.07em;background:var(--acc)"></div><div class="eyebrow" style="color:var(--mut);font-size:max(.3em,9px);margin-top:.6em">Fotografía · Video · Producción</div><div style="font-size:max(.32em,9px);color:var(--mut);margin-top:1.4em">sietecero.com</div></div>'
    faces=[cover,ficha]
    for n_,f in enumerate(content,start=3):faces.append(f(n_))
    if (len(faces)+2)%2:faces.append(gracias.replace('<div class="pg center">','<div class="pg center">',1)+'')
    faces+= [apend,brand]
    # números de página en caras de texto
    out=''
    for i in range(0,len(faces),2):
        out+='<div class="leaf"><div class="face front">%s</div><div class="face back">%s</div></div>\n'%(faces[i],faces[i+1])
    page='''<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Photobook · %s — SIETE.ZERO</title>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;800;900&family=Cormorant+Garamond:ital,wght@1,500;1,600&family=Space+Mono&display=swap" rel="stylesheet">
%s</head><body>
<div class="app"><header><a href="../" class="tb">&larr; Galería</a><span class="mono">Photobook · %d fotos</span><div class="top"><button class="tb" id="share">Compartir</button></div></header>
<div id="stage"><div id="win" aria-label="Photobook. Usa las flechas para pasar de página."><div id="book">
%s</div></div></div>
<nav><button id="prev" class="nb" aria-label="Página anterior">‹</button><span id="lbl" class="mono" style="min-width:12em;text-align:center">Portada</span><button id="next" class="nb" aria-label="Página siguiente">›</button></nav></div>
<div id="toast"></div>
%s</body></html>
'''%(esc(titulo),CSS,N,out,JS)
    os.makedirs(base+'/libro',exist_ok=True)
    open(base+'/libro/index.html','w',encoding='utf-8').write(page)
    print(gid,'->',base+'/libro/index.html',len(faces),'páginas',len(page)//1024,'KB')
if __name__=='__main__':
    for gid in sys.argv[1:]:build(gid)
