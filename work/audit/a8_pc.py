import os, sys, numpy as np, pickle, statsmodels.api as sm
E=pickle.load(open('/home/claude/pg/work/eicu_stays.pkl','rb')); M=pickle.load(open('/home/claude/pg/work/miiv_stays.pkl','rb'))
rows=[]
for st in (E['stays'],M['stays']):
    for s in st:
        v0=s['vasoStartHour']; r=[]; mm=[]
        for h in range(v0,min(v0+24,s['hours'])):
            m=s['series']['map'][h]; n=s['series']['nee'][h]
            if m is not None and n>0: r.append(m/n); mm.append(m)
        if r and s['outcome'] in ('Alive','Expired'):
            rows.append((min(r),np.median(mm),1 if s['outcome']=='Expired' else 0,max(s['series']['nee'][v0:min(v0+24,s['hours'])])))
r=np.array(rows); y=r[:,2]; lr=np.log(r[:,0]); lp=np.log(r[:,3]+1e-3)
for nm,X in [('ratio+peak (pipeline)',[lr,lp]),('ratio+peak+medMAP',[lr,lp,r[:,1]]),('peak+medMAP',[lp,r[:,1]])]:
    m=sm.Logit(y,sm.add_constant(np.column_stack(X))).fit(disp=0); print(nm,'p',m.pvalues.round(4).tolist())
