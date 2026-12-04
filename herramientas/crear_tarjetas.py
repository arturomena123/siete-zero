#!/usr/bin/env python3
"""Tarjetas coleccionables SIETE.ZERO.
Uso (desde la carpeta del sitio, NODE_PATH=$(npm root -g)):  python3 crear_tarjetas.py <id-galeria> <tarjetas.json>
tarjetas.json: lista de {foto:"028", nombre, numero, equipo, posicion, frase, fx, fy}  (fx/fy = punto de enfoque 0-100, opcional)
Crea en galerias/<carpeta>/tarjetas/: NNN.png (750x1050), hoja-impresion.pdf (carta, 9 por hoja) y index.html"""
import sys,os,json,subprocess
from PIL import Image
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from crear_calendario import accent
FOT={'alessandro-basoni':'Alessandro Basoni','julissa-macias':'Julissa Macias','arturo-mena':'Arturo Mena'}
CSS='''*{margin:0;box-sizing:border-box}body{background:#0a0a0a}
.c{width:750px;height:1050px;position:relative;overflow:hidden;background:#0d0d0d;color:#f2efe8;font-family:Inter,Archivo,sans-serif;--a:%(a)s;
clip-path:polygon(0 0,86%% 0,100%% 5%%,100%% 100%%,0 100%%)}
.c .b{position:absolute;inset:14px;border:3px solid var(--a);clip-path:polygon(0 0,86%% 0,100%% 5%%,100%% 100%%,0 100%%)}
.ph{position:absolute;left:30px;right:30px;top:30px;height:700px;background-size:cover;background-position:%(fx)s%% %(fy)s%%;clip-path:polygon(0 0,100%% 0,100%% 90%%,88%% 100%%,0 100%%)}
.ph:after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.25),transparent 25%%,transparent 70%%,rgba(13,13,13,.9))}
.n{position:absolute;right:46px;top:36px;font:900 150px/1 Inter;color:#fff;letter-spacing:-.06em;text-shadow:0 4px 30px rgba(0,0,0,.6);mix-blend-mode:normal}
.n i{font-style:normal;color:var(--a)}
.tag{position:absolute;left:46px;top:46px;background:var(--a);color:#0a0a0a;font:900 22px Inter;padding:8px 14px;letter-spacing:.06em;text-transform:uppercase}
.nm{position:absolute;left:44px;right:30px;top:690px;font:900 82px/.9 Inter;letter-spacing:-.045em;text-transform:uppercase}
.eq{position:absolute;left:46px;top:870px;font:800 28px Inter;letter-spacing:.08em;text-transform:uppercase;color:var(--a)}
.fr{position:absolute;left:46px;right:46px;top:915px;font:500 24px/1.3 Inter;color:#bdb9ae}
.ft{position:absolute;left:46px;right:46px;bottom:34px;display:flex;justify-content:space-between;font:700 17px Inter;letter-spacing:.14em;color:#8a8780;text-transform:uppercase}
.ft b{color:#f2efe8}'''
def tarjeta(t,serie,fot,a,carpeta):
    return '<div class="c"><div class="ph" style="background-image:url(file://%s)"></div><div class="b"></div><div class="tag">%s</div><div class="n"><i>#</i>%s</div><div class="nm">%s</div><div class="eq">%s</div><div class="fr">%s</div><div class="ft"><b>SIETE.ZERO</b><span>%s · %s</span></div></div>'%(
      os.path.abspath(os.path.join(carpeta,'f',t['foto']+'.jpg')),t.get('posicion',''),t.get('numero',''),t['nombre'].replace(' ','<br>',1) if len(t['nombre'])>13 else t['nombre'],t.get('equipo',''),t.get('frase',''),serie,fot)
def main(gid,jf):
    from playwright.sync_api import sync_playwright
    g=[x for x in json.load(open('galerias.json',encoding='utf-8')) if x['id']==gid][0]
    carpeta=g['url'].rstrip('/');out=os.path.join(carpeta,'tarjetas');os.makedirs(out,exist_ok=True)
    fot=FOT.get(g['fotografo'],g['fotografo']);data=json.load(open(jf,encoding='utf-8'))
    pngs=[]
    with sync_playwright() as p:
        b=p.chromium.launch();pg=b.new_page(viewport={'width':750,'height':1050})
        for i,t in enumerate(data,1):
            import colorsys;_r,_g,_b=[v/255 for v in accent(Image.open(os.path.join(carpeta,'t',t['foto']+'.jpg')).convert('RGB'))];_h,_l,_s=colorsys.rgb_to_hls(_r,_g,_b);_r,_g,_b=colorsys.hls_to_rgb(_h,max(_l,.55),max(_s,.8));ac='rgb(%d,%d,%d)'%(_r*255,_g*255,_b*255)
            serie='SZ-%04d'%i
            open('/tmp/tarjeta.html','w',encoding='utf-8').write('<meta charset=utf-8><style>'+CSS%{'a':ac,'fx':t.get('fx',50),'fy':t.get('fy',30)}+'</style>'+tarjeta(t,serie,fot,ac,carpeta));pg.goto('file:///tmp/tarjeta.html')
            pg.wait_for_timeout(300)
            f=os.path.join(out,'%03d.png'%i);pg.screenshot(path=f,omit_background=True);pngs.append(f)
        b.close()
    # hoja carta 3x3 (2.5x3.5in) con marcas de corte
    hojas=[pngs[i:i+9] for i in range(0,len(pngs),9)]
    html='<style>@page{size:8.5in 11in;margin:0}*{margin:0}body{font-family:Inter}.h{width:8.5in;height:11in;position:relative;page-break-after:always}.h img{position:absolute;width:2.5in;height:3.5in}.m{position:absolute;background:#999}</style>'
    for h in hojas:
        html+='<div class="h">'
        for k,f in enumerate(h):
            x=.5+(k%3)*2.5+(k%3)*.25;y=.25+(k//3)*3.5+(k//3)*.25
            html+='<img src="file://%s" style="left:%.2fin;top:%.2fin">'%(os.path.abspath(f),x,y)
        html+='</div>'
    open('/tmp/hoja.html','w').write(html)
    with sync_playwright() as p:
        b=p.chromium.launch();pg=b.new_page();pg.goto('file:///tmp/hoja.html');pg.wait_for_timeout(500)
        pg.pdf(path=os.path.join(out,'hoja-impresion.pdf'),width='8.5in',height='11in',print_background=True);b.close()
    pagina(g,fot,out,data)
    print(len(pngs),'tarjetas')
def pagina(g,fot,out,data):
    n=len(data)
    html=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'plantilla_tarjetas.html'),encoding='utf-8').read()
    html=html.replace('%%TITULO%%',g.get('evento') or g['titulo']).replace('%%FOTOGRAFO%%',fot).replace('%%N%%',str(n)).replace('%%DATA%%',json.dumps([{'n':d['nombre'],'e':d.get('equipo',''),'p':d.get('posicion','')} for d in data],ensure_ascii=False))
    open(os.path.join(out,'index.html'),'w',encoding='utf-8').write(html)
if __name__=='__main__':main(sys.argv[1],sys.argv[2])
