"""Model configuration selection using ONLY eICU grouped-by-hospital cross-validation. MIMIC is not loaded/scored here."""
import numpy as np, lightgbm as lgb
from sklearn.metrics import roc_auc_score, average_precision_score
from sklearn.model_selection import GroupKFold
src = open('build.py', encoding='utf-8').read().split('PARAMS = ')[0]
src = src.replace("miiv = pickle.load(open(f'{W}/miiv_stays.pkl', 'rb'))", "miiv = {'stays': []}")
src = src.replace("dfM = dfM[dfM.y.notna()].reset_index(drop=True)", "")
src = src.replace("XM = np.array([[np.nan if v is None else v for v in x] for x in dfM.X], float); yM = dfM.y.astype(int).values", "")
src = src.replace("print('MIMIC eligible hours', len(dfM), 'pos', yM.sum(), 'stays', dfM.sid.nunique())", "")
exec(src)
base=dict(objective='binary',learning_rate=0.03,feature_fraction=0.8,bagging_fraction=0.8,bagging_freq=1,lambda_l2=2.0,verbose=-1,seed=7,num_threads=2)
res=[]
for nl,nr,mdl in [(3,300,40),(3,500,40),(7,200,40),(7,400,40),(15,150,40),(7,200,80),(3,300,80)]:
    p=dict(base,num_leaves=nl,min_data_in_leaf=mdl); oof=np.zeros(len(yE))
    for tr,te in GroupKFold(5).split(XE,yE,groups=dfE.hosp):
        m=lgb.train(p,lgb.Dataset(XE[tr],yE[tr]),nr); oof[te]=m.predict(XE[te])
    res.append((round(roc_auc_score(yE,oof),4),round(average_precision_score(yE,oof),4),nl,nr,mdl)); print(res[-1])
best=max(res); print('BEST (internal AUROC):',best)
