import numpy as np, lightgbm as lgb
from sklearn.metrics import roc_auc_score, average_precision_score
from sklearn.model_selection import GroupKFold
exec(open('build.py', encoding='utf-8').read().split('PARAMS = ')[0])
SITE = ['fluid_cum','hour','uo_charted6','crt_age','lactate_age','hours_on_vaso','age']
def run(cols, params, nround):
    ix=[FEATURES.index(c) for c in cols]
    oof=np.zeros(len(yE))
    for tr,te in GroupKFold(5).split(XE,yE,groups=dfE.hosp):
        m=lgb.train(params,lgb.Dataset(XE[tr][:,ix],yE[tr]),nround); oof[te]=m.predict(XE[te][:,ix])
    f=lgb.train(params,lgb.Dataset(XE[:,ix],yE),nround); pm=f.predict(XM[:,ix])
    return roc_auc_score(yE,oof),average_precision_score(yE,oof),roc_auc_score(yM,pm),average_precision_score(yM,pm)
base=dict(objective='binary',learning_rate=0.03,num_leaves=7,min_data_in_leaf=40,feature_fraction=0.8,bagging_fraction=0.8,bagging_freq=1,lambda_l2=2.0,verbose=-1,seed=7,num_threads=2)
nosite=[f for f in FEATURES if f not in SITE]
for name,cols in [('all',FEATURES),('no-site',nosite)]:
    for nl,nr in [(3,300),(7,200),(7,400),(15,150)]:
        p=dict(base,num_leaves=nl); r=run(cols,p,nr)
        print(name,nl,nr,[round(x,3) for x in r])
