"""Build reference-vs-candidate side-by-side sheets and mean absolute pixel diff metrics."""
from pathlib import Path
import json
from PIL import Image, ImageChops, ImageStat

ROOT = Path(__file__).resolve().parents[1]
REF = ROOT / 'evidence' / 'reference'
CAND = ROOT / 'evidence' / 'candidate'
OUT = ROOT / 'evidence' / 'comparison'
OUT.mkdir(parents=True, exist_ok=True)

VIEWPORTS = ['432x768', '390x844']
SHOTS = ['wide', 'cctv', 'cashier', 'shelf', 'door', 'storage', 'product']
GAP = 8

metrics = {'viewports': {}, 'note': 'mean abs diff per channel on 0-255 RGB scale; reference left, candidate right'}
for vp in VIEWPORTS:
    metrics['viewports'][vp] = {}
    for shot in SHOTS:
        ref_path = REF / f'ref-{vp}-{shot}.png'
        cand_path = CAND / f'cand-{vp}-{shot}.png'
        if not ref_path.exists() or not cand_path.exists():
            raise SystemExit(f'missing screenshot: {ref_path.name} / {cand_path.name}')
        ref = Image.open(ref_path).convert('RGB')
        cand = Image.open(cand_path).convert('RGB')
        if ref.size != cand.size:
            raise SystemExit(f'size mismatch {vp}-{shot}: {ref.size} vs {cand.size}')
        diff = ImageChops.difference(ref, cand)
        mean_abs = sum(ImageStat.Stat(diff).mean) / 3.0
        metrics['viewports'][vp][shot] = {
            'width': ref.size[0],
            'height': ref.size[1],
            'meanAbsDiff': round(mean_abs, 2),
        }
        sheet = Image.new('RGB', (ref.size[0] * 2 + GAP, ref.size[1]), (24, 24, 24))
        sheet.paste(ref, (0, 0))
        sheet.paste(cand, (ref.size[0] + GAP, 0))
        sheet.save(OUT / f'{vp}-{shot}-side-by-side.png')

(OUT / 'metrics.json').write_text(json.dumps(metrics, indent=2) + '\n')
for vp, shots in metrics['viewports'].items():
    line = ', '.join(f"{s} {m['meanAbsDiff']}" for s, m in shots.items())
    print(f'{vp}: {line}')
print(f'wrote {len(VIEWPORTS) * len(SHOTS)} side-by-side sheets to {OUT.relative_to(ROOT)}')
