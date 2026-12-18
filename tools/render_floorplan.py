"""Read-only seed diagram; does not regenerate contracts or config. Requires Pillow."""
from pathlib import Path
import json
from PIL import Image, ImageDraw, ImageFont
R=Path(__file__).resolve().parents[1]
s=json.loads((R/'data/store.json').read_text())
W,H=1000,1400
im=Image.new('RGB',(W,H),'#f9f3e9');d=ImageDraw.Draw(im)
def font(size,b=False):
 p='/usr/share/fonts/truetype/dejavu/DejaVuSans'+('-Bold' if b else '')+'.ttf'
 try:return ImageFont.truetype(p,size)
 except OSError:return ImageFont.load_default()
def xy(x,z):return (500+x*85,730+z*85)
def centertext(text,x,y,size,b=False,fill='#42302b'):
 d.multiline_text((x,y),text,font=font(size,b),fill=fill,anchor='mm',align='center',spacing=3)
d.text((46,32),'TUGU MALANG • SHOP BLOCKING V2',font=font(35,True),fill='#75262b')
d.text((46,83),'Top view • model virtual, bukan denah cabang fisik',font=font(22),fill='#704f3c')
d.rounded_rectangle([xy(-4.45,-6),xy(4.45,6)],radius=12,fill='#f1e0c9',outline='#a67b57',width=3)
d.rectangle([xy(-4.45,-6),xy(4.45,-5.85)],fill='#8b262c')
for z in s['zones']:
 id=z['id']
 if id in ('aisle','entrance','storage'):continue
 x,y=z['centerXZ'];w,h=z['sizeXZ']
 col='#286348' if id=='bakpia_shelf' else '#a9423b' if id=='cashier' else '#c49056'
 d.rounded_rectangle([xy(x-w/2,y-h/2),xy(x+w/2,y+h/2)],radius=9,fill=col,outline='#744d35',width=2)
 # long side shelf labels below separately
 if id=='mini_shelf' or id=='regular_shelf':
  # vertical label
  label=Image.new('RGBA',(220,48));ld=ImageDraw.Draw(label)
  ld.text((110,24),'RAK MINI' if id=='mini_shelf' else 'RAK REGULAR',font=font(19,True),anchor='mm',fill='white')
  label=label.rotate(90,expand=True);px,py=xy(x,y);im.paste(label,(int(px-label.width/2),int(py-label.height/2)),label)
 else:centertext({'bakpia_shelf':'BAKPIA','cashier':'KASIR','promo':'ETALASE','island_left':'ISLAND\nKIRI','island_right':'ISLAND\nKANAN'}.get(id,id),*xy(x,y),15,True,'#fff7e4')
nodes={n['id']:n['xz'] for n in s['waypoints']}
for a,b in s['edges']:d.line([xy(*nodes[a]),xy(*nodes[b])],fill='#558773',width=3)
for id,(x,z) in nodes.items():
 px,py=xy(x,z);d.ellipse([px-5,py-5,px+5,py+5],fill='#296b54',outline='#fff',width=1)
centertext('TUGU MALANG',*xy(0,-5.75),17,True,'#fff3da')
centertext('GUDANG\nkanan belakang',*xy(2.86,-4.95),14,True)
centertext('PINTU / MASUK',*xy(-1.25,5.8),14,True)
centertext('JALUR\nTENGAH',*xy(0,-1.75),13,True,'#335b49')
d.text((50,1262),'●  Waypoint / edge: seed, wajib uji collision dengan mesh aktual.',font=font(19),fill='#335b49')
d.text((50,1300),'Acuan tampilan utama: HTML prototype V2, bukan gambar denah.',font=font(19),fill='#75262b')
im.save(R/'assets/reference/store-floorplan.png')
