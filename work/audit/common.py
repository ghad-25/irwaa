import json,glob,numpy as np, pandas as pd
D='/home/claude/pg/work/audit/out_v3/'
M=json.load(open(D+'metrics.json')); MODEL=json.load(open(D+'model.json'))
FEATURES=MODEL['featureNames']
def load(src):
    P=[json.load(open(f)) for f in glob.glob(D+f'patients/{src}-*.json')]
    P.sort(key=lambda d:int(d['id'].split('-')[1]))
    return P
def table(P):
    rows=[]
    for d in P:
        hosp=int(d['hospital'].split()[-1]) if d['id'].startswith('E') else -1
        for h,(r,l) in enumerate(zip(d['model']['risk'],d['model']['label'])):
            if r is not None and l is not None:
                rows.append(dict(sid=d['id'],hosp=hosp,h=h,y=l,risk=r,X=[np.nan if v is None else v for v in d['model']['features'][h]]))
    df=pd.DataFrame(rows); X=np.array(df.X.tolist(),float); return df,X
PARAMS = dict(objective='binary', learning_rate=0.03, num_leaves=3, min_data_in_leaf=40, feature_fraction=0.8,
              bagging_fraction=0.8, bagging_freq=1, lambda_l2=2.0, verbose=-1, seed=7, num_threads=2)
