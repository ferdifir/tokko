"""Rebuild the original, price-bearing reference crops (Pillow required). Run from project root."""
import json
from pathlib import Path
from PIL import Image, ImageOps
ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / 'assets/reference/pricelists'
PRODUCTS = ROOT / 'assets/products'
PRODUCTS.mkdir(exist_ok=True)
srcs = {
    'mini': 'ssstik.io_1797532505036.webp',
    'bakpia': 'ssstik.io_1797532498253.webp',
    'regular': 'ssstik.io_1797532496532.webp',
}
mini = [
('avocado','Avocado',19),('ting-ting-kacang','Ting-ting Kacang',19),('original-brownies','Original Brownies',20),
('choco-pandan','Choco Pandan',20),('brownies-susu','Brownies Susu',20),('apel-malang','Apel Malang',20),
('brownies-coklat','Brownies Coklat',22),('talas-keju','Talas Keju',22),('brownies-keju','Brownies Keju',22),
('brownies-tiramisu','Brownies Tiramisu',22),('durian','Durian',23),('black-forest','Black Forest',23)]
reg = [
('cokelat-pistachio','Cokelat Pistachio',42),('avocado','Avocado',37),('ting-ting-kacang','Ting-Ting Kacang',37),
('original-brownies','Original Brownies',39),('brownies-susu','Brownies Susu',39),('choco-pandan','Choco Pandan',39),
('apel-malang','Apel Malang',39),('brownies-keju','Brownies Keju',42),('brownies-coklat','Brownies Coklat',42),
('talas-keju','Talas Keju',42),('brownies-tiramisu','Brownies Tiramisu',42),('pink-lava','Pink Lava',44),
('black-forest','Black Forest',44),('durian','Durian',44),('choco-marble','Choco Marble',44)]
bak = [
('special-edition','Special Edition',40),('kacang-hijau','Kacang Hijau',27),('susu-vanila','Susu Vanila',27),('ubi-ungu','Ubi Ungu',27),
('coklat','Coklat',30),('keju','Keju',30),('klepon','Klepon',30),('apel-malang','Apel Malang',30)]
sets = {'mini':mini,'regular':reg,'bakpia':bak}
def bbox(cat, i):
    if cat == 'mini':
        xs = [(115,420),(420,720),(723,1032)]
        ys = [(344,580),(589,832),(847,1088),(1102,1340)]
        x0,x1=xs[i%3]; y0,y1=ys[i//3]
    elif cat == 'regular':
        xs = [(126,434),(430,673),(711,971)]
        ys = [(223,553),(553,743),(745,934),(937,1126),(1130,1337)]
        x0,x1=xs[i%3]; y0,y1=ys[i//3]
        if i in (1,2): y0=359
    else:
        xs = [(12,468),(469,911)]
        ys = [(351,650),(680,902),(932,1155),(1186,1408)]
        x0,x1=xs[i%2]; y0,y1=ys[i//2]
    return (x0,y0,x1,y1)
records=[]
for cat, items in sets.items():
    im=Image.open(SOURCES/srcs[cat]).convert('RGB')
    for i,(slug,name,k) in enumerate(items):
        id=f'{cat}-{slug}'
        box=bbox(cat,i)
        crop=im.crop(box)
        crop.thumbnail((512,512), Image.Resampling.LANCZOS)
        img_path=f'assets/products/{id}.webp'
        crop.save(ROOT/img_path, quality=91)
        records.append(dict(id=id,category=cat, name=name,pack={'mini':'Mini Pack','regular':'Regular Pack','bakpia':'Bakpia Bakar'}[cat],priceIDR=k*1000,sourcePriceIDR=k*1000,currency='IDR',image=img_path,imageKind='source_pricelist_crop_with_price',source=f'assets/reference/pricelists/{srcs[cat]}',sourceCropXYXY=list(box),available=None,weightGrams=None,ingredients=None,allergens=None,storageDays=None,productListingId=None,listingUrl=None))
catalog=dict(schemaVersion=1,brand='Tugu Malang',currency='IDR',priceStatus='source_reference_pending_owner_confirmation',transcribedDate='2026-12-18',priceEffectiveDate=None,products=records)
(ROOT/'data/catalog.json').write_text(json.dumps(catalog,ensure_ascii=False,indent=2)+'\n')
brand=ROOT/'assets/reference/brand'
brand.mkdir(exist_ok=True)
Image.open(SOURCES/srcs['mini']).crop((118,63,452,208)).save(brand/'lapis-logo-reference.webp',quality=95)
Image.open(SOURCES/srcs['bakpia']).crop((323,23,595,146)).save(brand/'bakpia-logo-reference.webp',quality=95)
# contact sheet (reference review, not an in-app asset)
from PIL import ImageDraw,ImageFont
sheet=Image.new('RGB',(1000,((len(records)+4)//5)*178),'#f8f3ed')
d=ImageDraw.Draw(sheet)
for j,p in enumerate(records):
    x=j%5*200;y=j//5*178
    im=Image.open(ROOT/p['image'])
    im.thumbnail((190,140))
    sheet.paste(im,(x+(200-im.width)//2,y))
    d.text((x+4,y+141),p['id'][:29],fill='black')
    d.text((x+4,y+155),str(p['priceIDR']),fill='black')
sheet.save(ROOT/'assets/reference/catalog-contact-sheet.jpg',quality=92)
print(f'{len(records)} products')
