from common import *
import lightgbm as lgb
from sklearn.model_selection import GroupKFold
from sklearn.metrics import roc_auc_score
PE=load('E'); dfE,XE=table(PE); yE=dfE.y.values.astype(int)
gkf=GroupKFold(5); oof=np.zeros(len(yE)); foldh={}
for k,(tr,te) in enumerate(gkf.split(XE,yE,groups=dfE.hosp)):
    assert not set(dfE.hosp.iloc[tr]) & set(dfE.hosp.iloc[te])
    m=lgb.train(PARAMS,lgb.Dataset(XE[tr],yE[tr]),500); oof[te]=m.predict(XE[te])
    for hh in dfE.hosp.iloc[te].unique(): foldh[hh]=k
print('reproduced oof auroc',round(roc_auc_score(yE,oof),4),'max |oof-risk|',np.abs(oof-dfE.risk.values).max())
# check modelId vs fold
bad=[d['id'] for d in PE if int(d['hospital'].split()[-1]) in foldh and d['model']['modelId']!=f"fold-{foldh[int(d['hospital'].split()[-1])]}"]
print('modelId mismatches',bad)
nolab=[(d['id'],d['hospital'],d['model']['modelId']) for d in PE if int(d['hospital'].split()[-1]) not in foldh]
print('stays whose hospital has no labelled rows',nolab)
print('hospitals',dfE.hosp.nunique(),'patients per hosp median',dfE.groupby('hosp').sid.nunique().median(),'max',dfE.groupby('hosp').sid.nunique().max())
# hours per hospital share
print(dfE.groupby('hosp').size().sort_values().tail(5))
