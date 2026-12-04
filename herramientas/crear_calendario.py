#!/usr/bin/env python3
"""Calendario 2027, media carta horizontal (8.5 x 5.5 in), para imprimir en casa.
Uso: python3 crear_calendario.py <carpeta_originales> <salida.pdf>
Cada mes toma su color de la propia foto; las fotos NUNCA se recortan (el diseño se adapta
a si la foto es vertical u horizontal). Edita PICKS para cambiar las fotos."""
import sys,os,calendar,html,subprocess,tempfile,colorsys
from PIL import Image,ImageOps
ANIO=2027
MESES=['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']
PICKS={1:'futf_003.JPG',2:'bsk_009.JPG',3:'ret_006.JPG',4:'fut_011.jpg',5:'futf_005.JPG',6:'fut_020.jpg',7:'bsk_019.JPG',8:'fut_007.JPG',9:'bsk_012.JPG',10:'ret_005.jpg',11:'ret_011.jpg',12:'ret_007.JPG'}
FERIADOS={(1,1):'Año Nuevo',(2,1):'Día de la Constitución',(3,15):'Natalicio de Benito Juárez',(5,1):'Día del Trabajo',(9,16):'Día de la Independencia',(11,15):'Día de la Revolución',(12,25):'Navidad'}
ESPECIALES={(2,14):'San Valentín',(3,25):'Jueves Santo',(3,26):'Viernes Santo',(5,10):'Día de las Madres',(6,20):'Día del Padre',(11,1):'Día de Muertos',(11,2):'Día de Muertos',(12,12):'Virgen de Guadalupe'}
def prep(src,dst,w=1800):
    im=ImageOps.exif_transpose(Image.open(src)).convert('RGB');im.thumbnail((w,w),Image.LANCZOS);im.save(dst,quality=88,optimize=True);return im
def accent(im):
    q=im.copy();q.thumbnail((120,120));q=q.quantize(colors=8,method=Image.MEDIANCUT)
    pal=q.getpalette()[:24];cnt=sorted(q.getcolors(),reverse=True);best=None
    for c,i in cnt:
        r,g,b=[v/255 for v in pal[i*3:i*3+3]];h,l,s=colorsys.rgb_to_hls(r,g,b)
        if .18<l<.78:
            sc=s*(c**.5)
            if best is None or sc>best[0]:best=(sc,h,l,s)
    if best is None:best=(0,.03,.4,.7)
    _,h,l,s=best;l=min(l,.40);s=max(s,.55);r,g,b=colorsys.hls_to_rgb(h,l,s);return (int(r*255),int(g*255),int(b*255))
def hx(c):return '#%02x%02x%02x'%c
def mix(c,k):return tuple(int(255-(255-v)*k) for v in c)   # mezcla con blanco (k=intensidad)
def notas(m):
    out=[];seen=set()
    items=sorted([(d,n,'f') for (mm,d),n in FERIADOS.items() if mm==m]+[(d,n,'e') for (mm,d),n in ESPECIALES.items() if mm==m])
    for d,n,t in items:
        if n in seen:continue
        seen.add(n);ds=[x for x,nn,_ in items if nn==n];out.append(('–'.join(map(str,ds)) if len(ds)>1 else str(d),n,t))
    return out
def cls(m,d,i):
    return ' '.join(c for c in [('s' if i==0 else ''),('f' if (m,d) in FERIADOS else ''),('e' if (m,d) in ESPECIALES else '')] if c)
def mes_html(m,img,r,ac):
    A=hx(ac);T=hx(mix(ac,.10));T2=hx(mix(ac,.22))
    nt=notas(m)
    first,ndays=calendar.monthrange(ANIO,m)   # lunes=0
    wd=lambda d:(date_wd(m,d))
    style='--a:%s;--t:%s;--t2:%s'%(A,T,T2)
    if r<1.2:   # ------- foto vertical: foto completa a la izquierda, calendario grande a la derecha
        ph=4.5;pw=ph*r
        if pw>3.9:pw=3.9;ph=pw/r
        top=.2+(4.5-ph)/2
        cal=calendar.Calendar(firstweekday=6);sem=cal.monthdayscalendar(ANIO,m)
        head=''.join('<th>%s</th>'%x for x in 'DLMMJVS')
        rows=''.join('<tr>'+''.join('<td></td>' if d==0 else '<td class="%s"><span>%d</span></td>'%(cls(m,d,i),d) for i,d in enumerate(w))+'</tr>' for w in sem)
        nh=''.join('<li class="%s"><b>%s</b> %s</li>'%(t,d,html.escape(n)) for d,n,t in nt)
        left=.2+pw+.32;wcal=7.9-left-.2
        return '''<section class="pg"><div class="panel" style="%s"><div class="wm" style="right:.1in;bottom:-.35in">%02d</div>
<div class="shadow" style="left:%.3fin;top:%.3fin;width:%.3fin;height:%.3fin"></div>
<div class="foto" style="left:%.3fin;top:%.3fin;width:%.3fin;height:%.3fin;background-image:url(%s)"></div>
<div class="calv" style="left:%.3fin;top:.2in;width:%.3fin;height:4.5in"><div class="band"><span class="mes">%s</span><span class="anio">%d</span></div>
<table><tr>%s</tr>%s</table><ul class="notas">%s</ul><div class="marca">SIETE.ZERO · sietecero.com</div></div></div></section>'''%(style,m,.2+.1,top+.1,pw,ph,.2,top,pw,ph,img,left,wcal,MESES[m-1].upper(),ANIO,head,rows,nh)
    # ------- foto horizontal: foto completa arriba-izquierda, título vertical y tira de días abajo
    ph=3.7;pw=ph*r
    if pw>5.9:pw=5.9;ph=pw/r
    rest=7.5-pw-.18
    nm=MESES[m-1].upper();fs=min(36,3.55*72/(len(nm)*.80))
    cells=''
    for d in range(1,ndays+1):
        i=(date_wd(m,d)+1)%7   # domingo=0
        cells+='<div class="c %s"><i>%s</i><b>%d</b></div>'%(cls(m,d,i),'DLMMJVS'[i],d)
    nt_txt=' &nbsp;·&nbsp; '.join('<span class="%s"><b>%s</b> %s</span>'%(t,d,html.escape(n)) for d,n,t in nt)
    return '''<section class="pg"><div class="panel" style="%s"><div class="wm" style="right:-.1in;top:-.45in">%02d</div>
<div class="shadow" style="left:%.3fin;top:%.3fin;width:%.3fin;height:%.3fin"></div>
<div class="foto" style="left:.2in;top:.2in;width:%.3fin;height:%.3fin;background-image:url(%s)"></div>
<div class="vt" style="left:%.3fin;top:.2in;width:%.3fin;height:%.3fin"><span class="vm" style="font-size:%.1fpt">%s</span><span class="va">%d</span></div>
<div class="strip" style="left:.2in;top:%.3fin;width:7.5in"><div class="days">%s</div><div class="nl">%s</div></div></div></section>'''%(style,m,.3,.3,pw,ph,pw,ph,img,.2+pw+.18,rest,ph,fs,nm,ANIO,.2+ph+.2,cells,nt_txt)
def date_wd(m,d):
    import datetime;return datetime.date(ANIO,m,d).weekday()
def portada(items,credito=''):
    # 12 fotos completas, en filas justificadas (sin recortes) dentro de 4.4 x 4.5 in
    W,H,G=4.4,4.5,.05;rows=[items[0:4],items[4:8],items[8:12]]
    hs=[(W-G*(len(r)-1))/sum(x[1] for x in r) for r in rows]
    tot=sum(hs)+G*2
    if tot>H:hs=[h*(H-G*2)/sum(hs) for h in hs]
    h2='';
    for r,h in zip(rows,hs):
        h2+='<div class="mr" style="height:%.3fin">%s</div>'%(h,''.join('<i style="width:%.3fin;background-image:url(%s)"></i>'%(h*x[1],x[0]) for x in r))
    return '''<section class="pg"><div class="panel" style="--a:#ff3b1f;--t:#f6efe6;--t2:#efe3d3"><div class="wm" style="left:-.15in;top:-.5in;font-size:210pt">27</div>
<div class="ct"><div class="eyebrow">Calendario</div><div class="y">%d</div><div class="brand">SIETE.ZERO</div><div class="sub">%s</div></div>
<div class="mosaico">%s</div></div></section>'''%(ANIO,html.escape(credito or 'Fotografía deportiva, cultural y de retrato'),h2)
CSS='''@page{size:8.5in 5.5in;margin:0}*{box-sizing:border-box;margin:0;padding:0}
html,body{font-family:Inter,Helvetica,Arial,sans-serif;color:#1a1714;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pg{position:relative;width:8.5in;height:5.5in;page-break-after:always;background:#fff;overflow:hidden}
.panel{position:absolute;left:.3in;top:.3in;width:7.9in;height:4.9in;background:var(--t);border-radius:.14in;overflow:hidden;border:1.2px solid var(--t2)}
.wm{position:absolute;font-weight:900;font-size:190pt;letter-spacing:-.06em;line-height:1;color:var(--a);opacity:.09;pointer-events:none}
.foto{position:absolute;background-size:100% 100%;background-repeat:no-repeat;clip-path:polygon(0 0,calc(100% - .32in) 0,100% .32in,100% 100%,.32in 100%,0 calc(100% - .32in));z-index:2}
.shadow{position:absolute;background:var(--a);clip-path:polygon(0 0,calc(100% - .32in) 0,100% .32in,100% 100%,.32in 100%,0 calc(100% - .32in));z-index:1}
.calv{position:absolute;display:flex;flex-direction:column;z-index:2}
.band{background:var(--a);color:#fff;display:flex;justify-content:space-between;align-items:baseline;padding:.09in .14in .08in;border-radius:.06in}
.mes{font-weight:900;font-size:22pt;letter-spacing:-.03em;line-height:1}.anio{font-size:9pt;letter-spacing:.3em;font-weight:700;opacity:.9}
table{width:100%;border-collapse:collapse;table-layout:fixed;margin-top:.08in}
th{font-size:7.5pt;font-weight:800;color:var(--a);padding:.03in 0 .05in;text-align:center;letter-spacing:.05em}
td{height:.4in;text-align:center;font-size:12pt;font-weight:700;vertical-align:middle;border-top:1px solid var(--t2)}
td.s,td.f{color:var(--a);font-weight:900}
td.e span{border-bottom:2.2px solid var(--a);padding-bottom:1px}
.notas{list-style:none;margin-top:.1in;font-size:8pt;line-height:1.55;color:#3a342d;flex:1}.notas b{margin-right:.06in;color:var(--a)}
.marca{font-size:6.5pt;letter-spacing:.16em;color:#8a8070;font-weight:700;border-top:1px solid var(--t2);padding-top:.06in}
.vt{position:absolute;z-index:2;display:flex;flex-direction:row;justify-content:flex-start;align-items:flex-start;gap:.05in;color:var(--a)}
.vm{writing-mode:vertical-rl;font-weight:900;letter-spacing:-.02em;line-height:1;text-orientation:mixed}
.va{writing-mode:vertical-rl;font-size:9pt;letter-spacing:.3em;font-weight:700;color:#3a342d;padding-top:.04in}
.strip{position:absolute;z-index:2}
.days{display:flex;background:#fff;border-radius:.06in;overflow:hidden;border:1px solid var(--t2)}
.c{flex:1;text-align:center;padding:.04in 0 .05in;border-right:1px solid var(--t2)}.c:last-child{border-right:0}
.c i{display:block;font-style:normal;font-size:5.5pt;font-weight:800;color:#8a8070;letter-spacing:.04em}
.c b{display:block;font-size:9.5pt;font-weight:800;line-height:1.35}
.c.s,.c.f{background:var(--t)}.c.s b,.c.f b,.c.s i{color:var(--a)}.c.e b{text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:2px}
.nl{margin-top:.07in;font-size:7.5pt;color:#3a342d}.nl b{color:var(--a);margin-right:.03in}
.ct{position:absolute;left:.3in;top:.2in;bottom:.2in;width:2.9in;display:flex;flex-direction:column;justify-content:flex-end;border-left:6px solid var(--a);padding-left:.2in;z-index:2}
.eyebrow{font-size:10pt;letter-spacing:.35em;text-transform:uppercase;color:#7a6f60;font-weight:700}
.y{font-weight:900;font-size:76pt;letter-spacing:-.05em;line-height:.9;margin:.05in 0 .15in}
.brand{font-weight:900;font-size:20pt;letter-spacing:-.03em}.sub{font-size:8.5pt;color:#4a4238;margin-top:.04in}
.mosaico{position:absolute;right:.2in;top:.2in;width:4.4in;height:4.5in;display:flex;flex-direction:column;justify-content:center;gap:.05in;z-index:2}
.mr{display:flex;gap:.05in;justify-content:center}.mr i{background-size:100% 100%;background-repeat:no-repeat;display:block;height:100%}'''
def main(files,out,credito=''):
    """files: lista de 12 rutas de foto (una por mes). credito: texto opcional para la portada."""
    tmp=tempfile.mkdtemp();pages='';cov=[]
    for m in range(1,13):
        dst=os.path.join(tmp,'m%02d.jpg'%m);im=prep(files[m-1],dst)
        r=im.width/im.height;ac=accent(im);u='file://'+dst
        pages+=mes_html(m,u,r,ac);cov.append((u,r))
        print(MESES[m-1],'%.2f'%r,'vertical' if r<1.2 else 'horizontal',hx(ac))
    doc='<!doctype html><html><head><meta charset="utf-8"><style>%s</style></head><body>%s%s</body></html>'%(CSS,portada(cov,credito),pages)
    hp=os.path.join(tmp,'cal.html');open(hp,'w',encoding='utf-8').write(doc)
    js="const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage();await p.goto('file://%s');await p.waitForTimeout(900);await p.pdf({path:'%s',width:'8.5in',height:'5.5in',printBackground:true});await b.close()})()"%(hp,out)
    jp=os.path.join(tmp,'r.js');open(jp,'w').write(js);subprocess.run(['node',jp],check=True)
    print('PDF:',out,os.path.getsize(out)//1024,'KB')
def elegir12(carpeta):
    """Elige 12 fotos de una galería: la mejor (nitidez + color) de cada doceava parte, descartando las muy pequeñas."""
    import numpy as np,glob
    fs=sorted(glob.glob(os.path.join(carpeta,'f','*.jpg')));pts=[]
    for f in fs:
        im=Image.open(f).convert('RGB');w,h=im.size
        g=np.asarray(im.convert('L').resize((w//3,h//3)),dtype=float)
        lap=(g[1:-1,1:-1]*4-g[:-2,1:-1]-g[2:,1:-1]-g[1:-1,:-2]-g[1:-1,2:]).var()
        hsv=np.asarray(im.resize((80,80)).convert('HSV'),dtype=float);sat=hsv[...,1].mean()/255
        peq=1.0 if max(w,h)>=1500 else .6      # las fotos chicas pesan menos
        pts.append((f,(lap**.5)*(.6+sat)*peq))
    n=len(pts);out=[]
    for k in range(12):
        seg=pts[k*n//12:(k+1)*n//12] or pts[-1:]
        out.append(max(seg,key=lambda x:x[1])[0])
    return out
if __name__=='__main__':
    # uso:  python3 crear_calendario.py <id-galeria>      (desde la carpeta del sitio)
    import json
    gid=sys.argv[1];g=[x for x in json.load(open('galerias.json',encoding='utf-8')) if x['id']==gid][0]
    base=g['url'].rstrip('/')
    nombre={'alessandro-basoni':'Alessandro Basoni','julissa-macias':'Julissa Macias','arturo-mena':'Arturo Mena'}.get(g['fotografo'],g['fotografo'])
    main(elegir12(base),base+'/calendario-2027.pdf','Fotografía: '+nombre)
