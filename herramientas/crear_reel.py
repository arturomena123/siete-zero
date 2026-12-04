#!/usr/bin/env python3
"""Reel (video corto, sin música) de una galería de SIETE.ZERO, con fotos completas y movimiento suave.
Uso (desde la carpeta del sitio):  python3 crear_reel.py <id-galeria> [horizontal]
Crea galerias/<carpeta>/reel/reel.mp4 (vertical 1080x1920) o reel-horizontal.mp4 (1920x1080) y la página reel/index.html"""
import sys,os,json,subprocess,tempfile
from PIL import Image,ImageDraw,ImageFont
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from crear_calendario import elegir12
FOT={'alessandro-basoni':'Alessandro Basoni','julissa-macias':'Julissa Macias','arturo-mena':'Arturo Mena'}
FB='/usr/share/fonts/opentype/inter/Inter-Black.otf';FR='/usr/share/fonts/opentype/inter/Inter-Bold.otf'
FPS=30;D=2.4;X=.5   # segundos por foto y duración del cruce
def tarjeta(path,W,H,lines,big=None,accent=(255,59,31)):
    im=Image.new('RGB',(W,H),(10,10,10));d=ImageDraw.Draw(im)
    s=W/1080 if W<H else H/1080
    d.rectangle([int(80*s),int(H*.30),int(80*s)+int(10*s),int(H*.30)+int(520*s)],fill=accent)
    y=int(H*.30)
    for txt,size,fnt,col in lines:
        f=ImageFont.truetype(fnt,int(size*s))
        # ajustar si no cabe
        while d.textlength(txt,font=f)>W-int(200*s) and size>20:
            size-=4;f=ImageFont.truetype(fnt,int(size*s))
        d.text((int(130*s),y),txt,font=f,fill=col);y+=int(size*s*1.25)
    im.save(path)
def reel(gid,horizontal=False):
    g=[x for x in json.load(open('galerias.json',encoding='utf-8')) if x['id']==gid][0]
    base=g['url'].rstrip('/');nombre=FOT.get(g['fotografo'],g['fotografo'])
    W,H=(1920,1080) if horizontal else (1080,1920)
    files=elegir12(base);tmp=tempfile.mkdtemp()
    intro=os.path.join(tmp,'intro.png');outro=os.path.join(tmp,'outro.png')
    titulo=(g.get('evento') or g['titulo']).upper()
    meta=' · '.join(x for x in [g.get('fecha',''),g.get('lugar','')] if x)
    L=[('SIETE.ZERO',60,FB,(242,239,232)),(titulo,120,FB,(255,255,255)),('Fotografía: '+nombre,52,FR,(190,186,178))]
    if meta:L.append((meta,44,FR,(138,135,128)))
    tarjeta(intro,W,H,L)
    tarjeta(outro,W,H,[('SIETE.ZERO',140,FB,(242,239,232)),('sietecero.com',64,FR,(190,186,178)),('Fotografía y video',44,FR,(138,135,128))])
    items=[(intro,2.6,None)]
    for f in files:
        im=Image.open(f);items.append((f,D,im.width/im.height))
    items.append((outro,2.8,None))
    cmd=['ffmpeg','-y','-loglevel','error'];flt=[];n=len(items)
    for i,(p,dur,r) in enumerate(items):
        cmd+=['-loop','1','-framerate',str(FPS),'-t','%.2f'%(dur+X),'-i',p]
        if r is None:
            flt.append('[%d:v]scale=%d:%d,setsar=1,format=yuv420p[v%d]'%(i,W,H,i))
        else:
            bw=int(min(.94*W,.88*H*r)//2*2)
            flt.append('[%d:v]split[a%d][b%d];[a%d]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,boxblur=40:8,eq=brightness=-0.2:saturation=1.1[bg%d];[b%d]scale=w=\'trunc(%d*(1+0.05*t/%.2f)/2)*2\':h=-2:eval=frame[fg%d];[bg%d][fg%d]overlay=x=(W-w)/2:y=(H-h)/2,setsar=1,format=yuv420p[v%d]'%(i,i,i,i,W,H,W,H,i,i,bw,dur+X,i,i,i,i))
    last='v0';acc=items[0][1]
    for i in range(1,n):
        off=acc-X*0 ;  # el cruce comienza X antes de que termine el clip anterior
        flt.append('[%s][v%d]xfade=transition=fade:duration=%.2f:offset=%.2f[x%d]'%(last,i,X,acc,i));last='x%d'%i;acc+=items[i][1]
    out=os.path.join(base,'reel');os.makedirs(out,exist_ok=True)
    name='reel-horizontal.mp4' if horizontal else 'reel.mp4'
    cmd+=['-filter_complex',';'.join(flt),'-map','[%s]'%last,'-r',str(FPS),'-c:v','libx264','-preset','veryfast','-crf','27','-pix_fmt','yuv420p','-movflags','+faststart','-an',os.path.join(out,name)]
    subprocess.run(cmd,check=True)
    print(gid,name,os.path.getsize(os.path.join(out,name))//1024,'KB',round(acc,1),'s')
    if not horizontal:pagina(g,base,nombre,out,files)
def pagina(g,base,nombre,out,files):
    pos='../t/'+os.path.basename(files[0])
    html='''<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Reel · %(t)s — SIETE.ZERO</title>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;800;900&family=Space+Mono&display=swap" rel="stylesheet">
<style>
:root{--bg:#0a0a0a;--fg:#f2efe8;--mut:#8a8780;--acc:#ff3b1f;color-scheme:dark}*{box-sizing:border-box;margin:0}
body{background:var(--bg);color:var(--fg);font-family:Archivo,Helvetica,Arial,sans-serif;min-height:100vh;display:flex;flex-direction:column;align-items:center;padding:0 4vw 40px}
a{color:inherit;text-decoration:none}.mono{font-family:'Space Mono',monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--mut)}
header{width:100%%;max-width:900px;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:calc(14px + env(safe-area-inset-top,0px)) 0 14px}
.tb{border:1px solid var(--fg);padding:10px 16px;font:800 12px Archivo,sans-serif;letter-spacing:.04em;text-transform:uppercase;background:none;color:var(--fg);cursor:pointer;white-space:nowrap}.tb:hover{background:var(--fg);color:#0a0a0a}
.tb.p{background:var(--acc);border-color:var(--acc);color:#0a0a0a}
video{width:min(100%%,calc((100vh - 190px)*9/16));max-height:calc(100vh - 190px);aspect-ratio:9/16;background:#000;display:block;margin:6px auto 0}
.bt{display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;justify-content:center}h1{font-weight:900;font-size:clamp(22px,4vw,34px);letter-spacing:-.03em;text-transform:uppercase;text-align:center;margin-top:14px}
#toast{position:fixed;left:50%%;bottom:30px;transform:translateX(-50%%);max-width:90vw;background:var(--fg);color:#0a0a0a;padding:11px 16px;font-weight:800;font-size:13px;opacity:0;transition:opacity .3s;pointer-events:none;text-align:center}#toast.on{opacity:1}
</style></head><body>
<header><a class="tb" href="../">&larr; Galería</a><span class="mono">Reel · %(n)s</span></header>
<video id="v" src="reel.mp4" poster="%(pos)s" controls playsinline muted loop preload="metadata"></video>
<h1>%(t)s</h1><p class="mono" style="margin-top:6px">Fotografía: %(n)s</p>
<div class="bt"><button class="tb p" id="sh">Compartir reel</button><a class="tb" href="reel.mp4" download="siete-zero-reel.mp4">Descargar</a></div>
<div id="toast"></div>
<script>
const $=id=>document.getElementById(id),toast=m=>{const t=$('toast');t.textContent=m;t.classList.add('on');setTimeout(()=>t.classList.remove('on'),4200)};
$('sh').onclick=async()=>{
 try{const r=await fetch('reel.mp4'),b=await r.blob(),f=new File([b],'siete-zero-reel.mp4',{type:'video/mp4'}),d={files:[f],title:document.title,text:'%(t)s · SIETE.ZERO'};
  if(navigator.canShare&&navigator.canShare(d)){try{await navigator.share(d)}catch(e){}return}
  const u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=f.name;document.body.appendChild(a);a.click();a.remove();toast('En esta computadora no se puede publicar directo. Se descargó el video listo para subirlo.')
 }catch(e){toast('No se pudo preparar el video')}};
</script></body></html>
'''%{'t':g.get('evento') or g['titulo'],'n':nombre,'pos':pos}
    open(os.path.join(out,'index.html'),'w',encoding='utf-8').write(html)
if __name__=='__main__':
    reel(sys.argv[1],len(sys.argv)>2 and sys.argv[2]=='horizontal')
