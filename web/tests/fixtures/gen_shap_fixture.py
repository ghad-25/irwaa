"""Generate tests/fixtures/shap-full.json: full-precision LightGBM pred_contrib (path-dependent TreeSHAP) for a sample of
real patients, used by tests/shap.test.ts to check the browser TreeSHAP to 1e-6.

Inputs: the native model files written by pipeline/build.py to work/models/ and the exported patient files in out/data/patients.
Run from the repo root:  python3 web/tests/fixtures/gen_shap_fixture.py
"""
import json, os
import numpy as np, lightgbm as lgb

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
PAT = os.path.join(ROOT, 'out', 'data', 'patients')
MOD = os.path.join(ROOT, 'work', 'models')
OUT = os.path.join(os.path.dirname(__file__), 'shap-full.json')

cohort = json.load(open(os.path.join(ROOT, 'out', 'data', 'cohort.json')))
by_model = {}
for s in cohort['patients']:  # deterministic order (cohort order); 2 patients per model id
    p = json.load(open(os.path.join(PAT, s['id'] + '.json')))
    mid = p['model']['modelId']
    if len(by_model.setdefault(mid, [])) < 2:
        by_model[mid].append(p)

boosters = {m: lgb.Booster(model_file=os.path.join(MOD, f'{m}.txt')) for m in by_model}
cases = []
for mid in sorted(by_model):
    for p in by_model[mid]:
        hours = [h for h, r in enumerate(p['model']['risk']) if r is not None]
        X = np.array([[np.nan if v is None else v for v in p['model']['features'][h]] for h in hours], float)
        cb = boosters[mid].predict(X, pred_contrib=True)
        raw = boosters[mid].predict(X, raw_score=True)
        cases.append(dict(id=p['id'], modelId=mid, hours=hours, contrib=[[float(v) for v in row] for row in cb], raw=[float(v) for v in raw]))
json.dump(dict(note='LightGBM pred_contrib (last column = expected value) and raw score on the exported 4-dp features.',
               lightgbm=lgb.__version__, cases=cases), open(OUT, 'w'), separators=(',', ':'))
print('wrote', OUT, sum(len(c['hours']) for c in cases), 'patient-hours from', len(cases), 'patients')
