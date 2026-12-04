import os, sys, copy, numpy as np, pandas as pd, lightgbm as lgb
sys.path.insert(0,'/home/claude/pg/pipeline'); os.chdir('/home/claude/pg/pipeline')
src=open('/home/claude/pg/pipeline/build.py').read().split('PARAMS = ')[0]
exec(src)
from sklearn.model_selection import GroupKFold
from sklearn.metrics import roc_auc_score, average_precision_score
P=dict(objective='binary', learning_rate=0.03, num_leaves=7, min_data_in_leaf=40, feature_fraction=0.8, bagging_fraction=0.8, bagging_freq=1, lambda_l2=2.0, verbose=-1, seed=7, num_threads=2)
def cv(XE,yE,g):
    oof=np.zeros(len(yE))
    for tr,te in GroupKFold(5).split(XE,yE,groups=g):
        m=lgb.train(P,lgb.Dataset(XE[tr],yE[tr]),200); oof[te]=m.predict(XE[te])
    return oof
def mk(stays, labfn=None):
    rows=table(stays); df=pd.DataFrame(rows); df=df[df.y.notna()].reset_index(drop=True)
    X=np.array([[np.nan if v is None else v for v in x] for x in df.X],float); return df,X,df.y.astype(int).values
base=cv(XE,yE,dfE.hosp); print('base oof auroc',round(roc_auc_score(yE,base),3),'auprc',round(average_precision_score(yE,base),3))
# (a) eICU labs delayed by 60 min (median result delay ~26-43 min, 90th pct ~70-100)
st2=copy.deepcopy(eicu['stays'])
for s in st2:
    for k in s['labs']: s['labs'][k]=[{'h':o['h']+1.0,'v':o['v']} for o in s['labs'][k]]
d2,X2,y2=mk(st2); o2=cv(X2,y2,d2.hosp); print('labs +60min auroc',round(roc_auc_score(y2,o2),3))
# (b) trivial baselines on same rows
fi=FEATURES.index
for f,sgn in [('nee',1),('map_mean6',-1),('bicarb_last',-1),('hour',-1),('nee_delta6',1),('hours_on_vaso',-1)]:
    x=XE[:,fi(f)]; x=np.where(np.isnan(x),np.nanmedian(x),x); print('single feature',f,round(roc_auc_score(yE,sgn*x),3))
# small logistic on 3 features grouped CV
from sklearn.linear_model import LogisticRegression
cols=[fi('nee'),fi('map_mean6'),fi('hr'),fi('bicarb_last')]
Xs=XE[:,cols]; Xs=np.where(np.isnan(Xs),np.nanmedian(Xs,axis=0),Xs); oofl=np.zeros(len(yE))
for tr,te in GroupKFold(5).split(Xs,yE,groups=dfE.hosp):
    lr=LogisticRegression(max_iter=1000).fit(Xs[tr],yE[tr]); oofl[te]=lr.predict_proba(Xs[te])[:,1]
print('logistic nee+map_mean6+hr+bicarb grouped CV auroc',round(roc_auc_score(yE,oofl),3))
lr=LogisticRegression(max_iter=1000).fit(Xs,yE); Xm=XM[:,cols]; Xm=np.where(np.isnan(Xm),np.nanmedian(Xs,axis=0),Xm); print('  same logistic on MIMIC',round(roc_auc_score(yM,lr.predict_proba(Xm)[:,1]),3))
# (c) label without death
def lab_nodeath(st,h):
    s=st['series']; n=st['hours']; nee=s['nee']; b=nee[h]; ba=len(s['agents'][h]); end=h+HORIZON
    for k in range(h+1,min(end,n-1)+1):
        if nee[k]>=b*1.5 and nee[k]-b>=0.05: return 1
        if len(s['agents'][k])>ba: return 1
    if end<=n-1 or st['dischargeHour']<=end+1: return 0
    return None
yd=np.array([lab_nodeath(eicu_by[s],h) for s,h in zip(dfE.sid,dfE.h)]) if False else None
SB={s['sid']:s for s in eicu['stays']}
yd=np.array([lab_nodeath(SB[s],h) for s,h in zip(dfE.sid,dfE.h)],dtype=float)
ok=~np.isnan(yd); print('escalation-only label: prevalence',round(yd[ok].mean(),3),'auroc of base oof',round(roc_auc_score(yd[ok],base[ok]),3))
od=cv(XE[ok],yd[ok].astype(int),dfE.hosp[ok]); print('  retrained escalation-only auroc',round(roc_auc_score(yd[ok],od),3))
# (d) hospital-level bootstrap CI, and paired model-vs-rules difference
RNG=np.random.default_rng(1)
def boot(groups, fn, B=1000):
    ug=np.unique(groups); idx={g:np.where(groups==g)[0] for g in ug}; v=[]
    for _ in range(B):
        ii=np.concatenate([idx[g] for g in RNG.choice(ug,len(ug))]); 
        if len(np.unique(yE[ii]))<2: continue
        v.append(fn(ii))
    return np.percentile(v,[2.5,97.5]).round(3)

SBM={s['sid']:s for s in miiv['stays']}
def rs(df,SBx):
    out=[]
    for sid,h in zip(df.sid,df.h):
        f,pr,sc=evaluate(SBx[sid],h); out.append(sc+{'HIGH':100,'MODERATE':50,'LOW':0}[pr])
    return np.array(out,float)
rsE=rs(dfE,SB)
print('internal CI by hospital', boot(dfE.hosp.values, lambda ii: roc_auc_score(yE[ii],base[ii])))
print('internal model-rules AUROC diff CI by hospital', boot(dfE.hosp.values, lambda ii: roc_auc_score(yE[ii],base[ii])-roc_auc_score(yE[ii],rsE[ii])))
# external paired diff
fin=lgb.train(P,lgb.Dataset(XE,yE),200); pM=fin.predict(XM); rsM=rs(dfM,SBM)
yE_backup=yE; yE=yM
print('external auroc',round(roc_auc_score(yM,pM),3),'rules',round(roc_auc_score(yM,rsM),3),'diff CI by patient', boot(dfM.sid.values, lambda ii: roc_auc_score(yM[ii],pM[ii])-roc_auc_score(yM[ii],rsM[ii])))
yE=yE_backup
# (e) excluding estimated-dose stays
est={s['sid'] for s in eicu['stays'] if s['neeEstimated']}
mk_=~dfE.sid.isin(est).values; print('stays with neeEstimated',len(est),'of',len(eicu['stays']),'| oof auroc on non-estimated stays',round(roc_auc_score(yE[mk_],base[mk_]),3),'estimated',round(roc_auc_score(yE[~mk_],base[~mk_]),3))
print('hours: estimated-dose stays share',round((~mk_).mean(),3))
