#!/usr/bin/env python3
"""Página 'Hoja carta' (6 fotos elegidas por el cliente) de una galería. Uso (desde la carpeta del sitio): python3 crear_hoja.py <id-galeria>"""
import sys,os,json
FOT={'alessandro-basoni':'Alessandro Basoni','julissa-macias':'Julissa Macias','arturo-mena':'Arturo Mena'}
gid=sys.argv[1];g=[x for x in json.load(open('galerias.json',encoding='utf-8')) if x['id']==gid][0]
c=g['url'].rstrip('/');h=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'plantilla_hoja.html'),encoding='utf-8').read()
for k,v in {'%%TITULO%%':(g.get('evento') or g['titulo']).replace("'",""),'%%FOTOGRAFO%%':FOT.get(g['fotografo'],g['fotografo']),'%%ID%%':gid,'%%N%%':str(g['fotos'])}.items():h=h.replace(k,v)
os.makedirs(c+'/hoja',exist_ok=True);open(c+'/hoja/index.html','w',encoding='utf-8').write(h);print('ok',c+'/hoja/')
