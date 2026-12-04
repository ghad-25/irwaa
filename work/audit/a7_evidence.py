import os, sys, numpy as np, pandas as pd
sys.path.insert(0,'/home/claude/pg/pipeline'); os.chdir('/home/claude/pg/pipeline')
exec(open('build.py').read().split('PARAMS = ')[0])
import statsmodels.api as sm
from sklearn.metrics import roc_auc_score
for srcn,df,stays in [('eICU',dfE,eicu['stays']),('MIMIC',dfM,miiv['stays'])]:
    sb={s['sid']:s for s in stays}; rows=[]
    for sid,h,y in zip(df.sid,df.h,df.y):
        f,pr,_=evaluate(sb[sid],h); m=sb[sid]['series']['map'][h]
        rows.append(dict(sid=sid,y=int(y),disc='DISCORDANT' in f,rise=('NEE_RISING' in f) or ('AGENT_ADDED' in f),perf=any(r in f for r in ('UO_LOW','LACTATE_RISING','LACTATE_NOT_CLEARING','CRT_DELAYED')),ok=m is not None and m>=65))
    r=pd.DataFrame(rows); r=r[r.ok]
    g=r.groupby(['rise','perf']).y.agg(['mean','size']); print(srcn,'\n',g)
    a=r[r.rise].y.mean(); b=r[~r.rise].y.mean(); print('  RR pressor-rising alone (no perfusion requirement)',round(a/b,2))
    rr=r[r.rise]; print('  within pressor-rising hours: perf signal vs not',round(rr[rr.perf].y.mean(),3),round(rr[~rr.perf].y.mean(),3))
    print('  discordant hours',r.disc.sum(),'patients contributing',r[r.disc].sid.nunique())
# pressure cost vs peak dose
rows=[]
for stays in (eicu['stays'],miiv['stays']):
    for s in stays:
        v0=s['vasoStartHour']; rr=[];mm=[];nn=[]
        for h in range(v0,min(v0+24,s['hours'])):
            m=s['series']['map'][h]; n=s['series']['nee'][h]
            if m is not None and n>0: rr.append(m/n); mm.append(m); nn.append(n)
        if rr and s['outcome'] in ('Alive','Expired'):
            rows.append(dict(minratio=min(rr),medmap=np.median(mm),maxnee=max(nn),hrs=len(rr),died=int(s['outcome']=='Expired'),src=s['source'][:4],est=s['neeEstimated']))
d=pd.DataFrame(rows); print('n',len(d),'deaths',d.died.sum())
allst=len(eicu['stays'])+len(miiv['stays']); print('stays excluded from pressure-cost analysis',allst-len(d))
print('spearman log(minratio) vs log(maxnee)', round(d[['minratio','maxnee']].apply(np.log).corr('spearman').iloc[0,1],3))
print('AUC death: -log minratio',round(roc_auc_score(d.died,-np.log(d.minratio)),3),' maxnee',round(roc_auc_score(d.died,d.maxnee),3),' -medmap',round(roc_auc_score(d.died,-d.medmap),3))
X=sm.add_constant(np.column_stack([np.log(d.minratio),np.log(d.maxnee),d.medmap]))
m=sm.Logit(d.died,X).fit(disp=0); print('logit death ~ log ratio + log maxNEE + medMAP: p',m.pvalues.round(4).tolist(),'coef',m.params.round(3).tolist())
X=sm.add_constant(np.column_stack([np.log(d.maxnee),d.medmap])); m=sm.Logit(d.died,X).fit(disp=0); print('logit death ~ log maxNEE + medMAP p',m.pvalues.round(6).tolist())
print('hours available (first 24h) died vs alive', d.groupby('died').hrs.median().to_dict())
print('mortality by source', d.groupby('src').died.agg(['mean','size']).to_dict())
d['t']=pd.qcut(d.minratio,3,labels=['low','mid','high']); print(d.groupby('t',observed=True).agg(n=('died','size'),mort=('died','mean'),maxnee=('maxnee','median'),medmap=('medmap','median'),est=('est','mean')))
print('ratio > 5000 (NEE<~0.015)',(d.minratio>5000).sum())
