"""Handoff integrity checks (stdlib); optional extra schema validation with jsonschema."""
from pathlib import Path
import json
from collections import Counter
from hashlib import sha256
ROOT=Path(__file__).resolve().parents[1]
def read(p):return json.loads((ROOT/p).read_text())
def require(c, message):
 if not c:raise AssertionError(message)
for p in ROOT.rglob('*.json'):json.loads(p.read_text())
cat=read('data/catalog.json'); products=cat['products']; idx={p['id']:p for p in products}
require(len(products)==len(idx)==35,'35 unique SKU')
require(Counter(p['category'] for p in products)=={'mini':12,'regular':15,'bakpia':8},'category counts')
for p in products:
 require(p['priceIDR']==p['sourcePriceIDR'] and p['priceIDR']>0,'price mismatch in source snapshot '+p['id'])
 require(p['imageKind']=='source_pricelist_crop_with_price','image kind')
 require((ROOT/p['image']).is_file() and (ROOT/p['source']).is_file(),'missing art/source '+p['id'])
 require(p['available'] is None and p['listingUrl'] is None,'unverified metadata '+p['id'])
 require(p['priceIDR']%1000==0,'price int')
 require(p['sourceCropXYXY'][2]>p['sourceCropXYXY'][0] and p['sourceCropXYXY'][3]>p['sourceCropXYXY'][1], 'bad crop')
require({k:(min(p['priceIDR'] for p in products if p['category']==k),max(p['priceIDR'] for p in products if p['category']==k)) for k in ['mini','regular','bakpia']}=={'mini':(19000,23000),'regular':(37000,44000),'bakpia':(27000,40000)},'range')
for sku,price in [('mini-avocado',19000),('mini-ting-ting-kacang',19000),('regular-brownies-keju',42000),('mini-brownies-keju',22000),('bakpia-special-edition',40000)]:
 require(idx[sku]['priceIDR']==price,sku)
require(sum(idx[k]['priceIDR'] for k in ['bakpia-kacang-hijau','regular-avocado','bakpia-keju'])==94000,'bundle 94k')
require(sum(idx[k]['priceIDR'] for k in ['regular-original-brownies','mini-brownies-keju'])==61000,'bundle 61k')
store=read('data/store.json'); nodes={n['id']:n for n in store['waypoints']}; edges=store['edges']
require(all(a in nodes and b in nodes for a,b in edges),'bad graph edge')
reach={'entrance'}
while True:
 before=len(reach)
 for a,b in edges:
  if a in reach:reach.add(b)
  if b in reach:reach.add(a)
 if len(reach)==before:break
require(reach==set(nodes),'disconnected graph')
characters=read('data/characters.json')['characters']
require(all(c['home'] in nodes for c in characters),'invalid actor home')
require(all(p['home'] in nodes for p in store['props']),'invalid prop home')
ctx=read('fixtures/scene-validation-context.json')
valid_names=sorted(p.name for p in (ROOT/'fixtures').glob('scene-valid-*.json'))
camera_ids={c['id'] for c in store['cameras']}; actor_roles={c['id']:c['role'] for c in characters}
def reference_semantics(plan):
 # Fixture-only contextual checks; not a replacement for runtime semantic/policy/nav validator.
 if sum(s['timeoutMs'] for s in plan['steps'])>45000 or len(plan['steps'])>8:return False
 used=set();held_phone=None;active={a for a,status in ctx['actorState'].items() if status.startswith('active')}
 for step in plan['steps']:
  actor=step.get('actorId');target=step.get('targetId');act=step['action']
  if actor:
   used.add(actor)
   if actor not in ctx['actors']:return False
  if target in ctx['actors']:used.add(target)
  if target and target not in set(nodes)|set(ctx['actors'])|{z['id'] for z in store['zones']}:return False
  if set(step.get('skuIds',[]))-set(idx):return False
  if step.get('offerId') and step['offerId'] not in ctx['offerIds']:return False
  if act=='camera' and step['shot'] not in camera_ids:return False
  if act=='prop' and step['propId'] not in ctx['propIds']:return False
  if act=='prop' and step['propId']=='phone':
   if step['verb']=='pick':held_phone=actor
   if step['verb']=='place':
    if held_phone!=actor:return False
    held_phone=None
  if act=='phone_voice' and held_phone!=actor:return False
  if act=='enter':
   if actor not in ctx['capabilities']['enterableActorIds'] or actor in active or len(active)>=ctx['maxActors'] or target not in nodes:return False
   active.add(actor)
  elif act=='exit':
   if actor not in active or actor_roles.get(actor) not in {'fictional_customer','fictional_manager','fictional_delivery'}:return False
   active.remove(actor)
  elif actor and actor not in active:return False
  if target in ctx['actors'] and target not in active:return False
 return held_phone is None and set(plan['actorGenerations'])==used and all(ctx['actorGenerations'].get(a)==g for a,g in plan['actorGenerations'].items())
for name in valid_names:
 plan=read('fixtures/'+name);require(reference_semantics(plan),'valid fixture failed contextual checks '+name)
for name in ['scene-invalid-semantic.json','scene-invalid-lifecycle.json','scene-invalid-stale-generation.json']:
 require(not reference_semantics(read('fixtures/'+name)),'invalid semantic fixture accepted '+name)
require(store['schemaVersion']==2 and store['defaults']['externalAiEnabled'] is False,'config version and default')
require(store['storeInfo']['contact']=='082379790836' and store['storeInfo']['hoursDisplay']=='Buka Setiap Hari 08.00–20.30 WIB','store info')
require(store['storeInfo']['address']=='Jalan Raya Gending, 50 M Barat Pabrik Sasa, pas depan Puskesmas Gending, selatan jalan.','store address')
require(camera_ids=={'wide','cctv','cashier','shelf','door','storage','product','dialogue'},'camera reference mismatch')
require(store['population']['staffCount']==2 and [store['quality'][t]['maxActors'] for t in ['low','medium','high']]==[4,6,8],'pool cap defaults')
require(len(read('data/scene-seeds.json')['seeds'])>=20,'event inspiration breadth')
require((ROOT/'docs/11-LIVING-WORLD.md').is_file(),'world spec absent')
ref=ROOT/'assets/reference/approved-v2/Tugu-Malang-Living-Store-3D-Prototype.html'
expected=(ref.parent/'PROTOTYPE.sha256').read_text().split()[0]
require(sha256(ref.read_bytes()).hexdigest()==expected,'V2 ref checksum')
require((ref.parent/'mockup-03-quality-target.png').is_file(),'mockup reference absent')
population=read('fixtures/population-scenario.json')
require({x['event']['type'] for x in population['sequence'] if 'event' in x}=={'room','join','comment'},'population events missing')
print('PASS v0.2 contextual fixtures, storeInfo, eight camera IDs, cast caps, event seeds, exact V2 SHA-256')
events=[json.loads(line) for line in (ROOT/'fixtures/linktok-events.jsonl').read_text().splitlines()]
require({e['type'] for e in events}=={'comment','gift','like','follow','share','join','room','status'},'fixture missing event')
require(all((ROOT/f'docs/{i:02d}-{d}.md').is_file() for i,d in enumerate(['PRD','ARCHITECTURE','AI-DIRECTOR','VISUAL-ASSETS','LINKTOK','COMMERCE','TEST-RELEASE','ROADMAP','DECISIONS','REFERENCES'],1)),'document missing')
require((ROOT/'assets/reference/store-floorplan.png').is_file(),'floorplan missing')
print('PASS stdlib: 35 SKU, ranges, image refs, bundle totals, graph, actor/prop/scene refs, docs and eight LinkTok types')
try:from jsonschema import Draft202012Validator
except ImportError:
 print('SKIP extra JSON Schema validation: install jsonschema if desired')
else:
 def validator(name):
  schema=read('contracts/'+name+'.schema.json');Draft202012Validator.check_schema(schema);return Draft202012Validator(schema)
 validator('catalog').validate(cat)
 eventv=validator('linktok-event')
 for e in events:eventv.validate(e)
 for line in (ROOT/'fixtures/linktok-invalid.jsonl').read_text().splitlines():
  try:bad=json.loads(line)
  except json.JSONDecodeError:continue
  require(not eventv.is_valid(bad),'invalid event accepted')
 scenev=validator('scene-plan')
 for name in valid_names+['scene-invalid-semantic.json','scene-invalid-lifecycle.json','scene-invalid-stale-generation.json']:
  scenev.validate(read('fixtures/'+name))
 require(not scenev.is_valid(read('fixtures/scene-invalid-schema.json')),'invalid action accepted')
 sem=read('fixtures/scene-invalid-semantic.json')
 require(any(set(step.get('skuIds',[]))-set(idx) for step in sem['steps']),'semantic invalid fixture not actually invalid')
 print('PASS JSON Schema: catalog, all 8 event kinds, invalid events, all ScenePlan v2 schema fixtures (including rejected semantic cases)')
