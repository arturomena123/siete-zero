#!/usr/bin/env python3
"""Graba la firma del fotógrafo ("© Nombre · Derechos reservados · sietecero.com") en la parte baja de las fotos de una galería (f/ y t/).
Uso (desde la carpeta del sitio):  python3 firmar_fotos.py <id-galeria>
Es seguro correrlo más de una vez: si la galería ya está firmada no hace nada (usa firmado.txt como marca).
Las fotos originales/HD que entregas al cliente no se tocan: quedan sin firma."""
import sys,os,json,glob
from PIL import Image,ImageDraw,ImageFont
FOT={'alessandro-basoni':'Alessandro Basoni','julissa-macias':'Julissa Macias','arturo-mena':'Arturo Mena'}
FONT='/usr/share/fonts/opentype/inter/Inter-SemiBold.otf'
def firmar(path,texto):
    im=Image.open(path).convert('RGB');w,h=im.size
    fs=max(8,round(min(w,h)*.0135));f=ImageFont.truetype(FONT,fs)
    m=round(fs*.9);band=round(fs*2.6)
    ov=Image.new('RGBA',(w,h),(0,0,0,0));d=ImageDraw.Draw(ov)
    for i in range(band):  # degradado oscuro suave abajo para que el texto se lea sobre cualquier foto
        a=int(45*(i/band)**1.5);d.line([(0,h-band+i),(w,h-band+i)],fill=(0,0,0,a))
    d.text((m,h-m-fs*1.1),texto,font=f,fill=(255,255,255,165))
    Image.alpha_composite(im.convert('RGBA'),ov).convert('RGB').save(path,'JPEG',quality=90,optimize=True)
def main(gid):
    g=[x for x in json.load(open('galerias.json',encoding='utf-8')) if x['id']==gid][0]
    c=g['url'].rstrip('/');marca=os.path.join(c,'firmado.txt')
    if os.path.exists(marca):print(gid,'ya estaba firmada:',open(marca,encoding='utf-8').read().strip());return
    texto='© %s · Derechos reservados · sietecero.com'%FOT.get(g['fotografo'],g['fotografo']);n=0
    for k in ('f','t'):
        for p in sorted(glob.glob(os.path.join(c,k,'*.jpg'))):firmar(p,texto);n+=1
    open(marca,'w',encoding='utf-8').write(texto+'\n');print(gid,n,'fotos firmadas')
if __name__=='__main__':main(sys.argv[1])
