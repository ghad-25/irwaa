import numpy as np, json
exec(open('build.py', encoding='utf-8').read().split('PARAMS = ')[0])
RNG=np.random.default_rng(11)
def rr_ci(y, g, grp, B=2000):
    ug=np.unique(grp); idx={u:np.where(grp==u)[0] for u in ug}; vals=[]
    for _ in range(B):
        s=RNG.choice(ug,len(ug)); ii=np.concatenate([idx[u] for u in s]); a=y[ii][g[ii]==1]; b=y[ii][g[ii]==0]
        if len(a)>5 and len(b)>5 and b.mean()>0: vals.append(a.mean()/b.mean())
    return [round(float(np.percentile(vals,2.5)),2), round(float(np.percentile(vals,97.5)),2)]
out={}
for src,df,stays in [('eICU',dfE,eicu['stays']),('MIMIC',dfM,miiv['stays'])]:
    sb={s['sid']:s for s in stays}
    disc=[]; maps=[]
    for sid,h in zip(df.sid,df.h):
        fired,pr,_=evaluate(sb[sid],h); disc.append(1 if 'DISCORDANT' in fired else 0); maps.append(sb[sid]['series']['map'][h])
    disc=np.array(disc); maps=np.array([np.nan if m is None else m for m in maps]); y=df.y.astype(int).values
    ok=maps>=65
    yy,gg,grp=y[ok],disc[ok],df.sid.values[ok]
    a,b=yy[gg==1],yy[gg==0]
    out[src]=dict(hoursMapOk=int(ok.sum()),discordantHours=int(gg.sum()),escRateDiscordant=round(float(a.mean()),3),escRateNot=round(float(b.mean()),3),
                  relativeRisk=round(float(a.mean()/b.mean()),2), rrCI=rr_ci(yy,gg,grp))
# pressure cost and mortality: lowest MAP/NEE in first 24 h on vasopressors (pooled)
rows=[]
for stays in (eicu['stays'],miiv['stays']):
    for s in stays:
        v0=s['vasoStartHour']; r=[]; m_ok=[]
        for h in range(v0,min(v0+24,s['hours'])):
            m=s['series']['map'][h]; n=s['series']['nee'][h]
            if m is not None and n>0: r.append(m/n); m_ok.append(m)
        if r and s['outcome'] in ('Alive','Expired'):
            rows.append((min(r), float(np.median(m_ok)), 1 if s['outcome']=='Expired' else 0, max(s['series']['nee'][v0:min(v0+24,s['hours'])])))
r=np.array(rows); q=np.quantile(r[:,0],[1/3,2/3])
terc=[]
for lo,hi,nm in [(-1,q[0],'low'),(q[0],q[1],'mid'),(q[1],1e9,'high')]:
    mk=(r[:,0]>lo)&(r[:,0]<=hi); terc.append(dict(tertile=nm,n=int(mk.sum()),mortality=round(float(r[mk,2].mean()),3),medianMap=round(float(np.median(r[mk,1])),1),
        ratioRange=[round(float(r[mk,0].min()),0),round(float(r[mk,0].max()),0)]))
out['pressureCost']=dict(nPatients=len(r),tertiles=terc)
# same split by median MAP alone
qm=np.quantile(r[:,1],[1/3,2/3]); tm=[]
for lo,hi,nm in [(-1,qm[0],'low'),(qm[0],qm[1],'mid'),(qm[1],1e9,'high')]:
    mk=(r[:,1]>lo)&(r[:,1]<=hi); tm.append(dict(tertile=nm,n=int(mk.sum()),mortality=round(float(r[mk,2].mean()),3)))
out['mapAlone']=dict(tertiles=tm)
print(json.dumps(out,indent=1))
json.dump(out,open(os.path.join(W,'evidence.json'),'w'),indent=1)

# ---- confidence intervals + trend test, then merge into metrics.json ----
import math
from scipy import stats
def wilson(k, n, z=1.96):
    p=k/n; d=1+z*z/n; c=p+z*z/(2*n); s=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n)); return [round((c-s)/d,3), round((c+s)/d,3)]
for blk,key in [(out['pressureCost']['tertiles'],0),(out['mapAlone']['tertiles'],1)]:
    for t in blk:
        k=round(t['mortality']*t['n']); t['deaths']=int(k); t['ci']=wilson(k,t['n'])
# trend: logistic regression of death on log(min MAP/NEE) and on median MAP, separately and together
import statsmodels.api as sm
x1=np.log(r[:,0]); x2=r[:,1]; y=r[:,2]
m1=sm.Logit(y,sm.add_constant(x1)).fit(disp=0); m2=sm.Logit(y,sm.add_constant(x2)).fit(disp=0); m3=sm.Logit(y,sm.add_constant(np.column_stack([x1,x2]))).fit(disp=0)
out['pressureCost']['pTrend']=float(m1.pvalues[1]); out['mapAlone']['pTrend']=float(m2.pvalues[1])
out['pressureCost']['pAdjustedForMap']=float(m3.pvalues[1]); out['mapAlone']['pAdjustedForPressureCost']=float(m3.pvalues[2])
out['pressureCost']['aucDeath']=round(float(roc_auc_score(y,-x1)),3)
x4=np.log(r[:,3]+1e-3); m4=sm.Logit(y,sm.add_constant(np.column_stack([x1,x4]))).fit(disp=0)
out['pressureCost']['pAdjustedForPeakDose']=float(m4.pvalues[1]); m5=sm.Logit(y,sm.add_constant(np.column_stack([x1,x4,x2]))).fit(disp=0); out['pressureCost']['pAdjustedForDoseAndMap']=float(m5.pvalues[1]); out['pressureCost']['spearmanWithPeakDose']=round(float(stats.spearmanr(r[:,0],r[:,3]).correlation),3); out['mapAlone']['aucDeath']=round(float(roc_auc_score(y,-x2)),3)
print(json.dumps({k:out[k] for k in ('pressureCost','mapAlone')},indent=0)[:1500])
M=json.load(open(os.path.join(OUT,'metrics.json'),encoding='utf-8'))
M['evidence']=dict(
  discordant={'eICU':out['eICU'],'MIMIC':out['MIMIC'],
    'definition':'Among vasopressor hours with MAP >= 65 mmHg: escalation rate in the next 6 h when the DISCORDANT rule fired vs not; relative risk with 95% CI (bootstrap by patient).'},
  pressureCost=dict(out['pressureCost'], definition='Lowest MAP/NEE (mmHg per mcg/kg/min) in the first 24 h on vasopressors, tertiles; ICU mortality with Wilson 95% CI. Pooled eICU + MIMIC demo stays. This is essentially a vasopressor-dose signal: at similar blood pressure, the patients who needed much more drug to hold it died more often. It adds information beyond MAP alone, but after adjusting for both peak dose and MAP it adds nothing further (see pAdjustedForDoseAndMap) — it is not a new marker independent of dose. Descriptive association, not causal; confounded by illness severity.'),
  mapAlone=dict(out['mapAlone'], definition='Same patients split by median MAP in the first 24 h on vasopressors.'))
json.dump(M,open(os.path.join(OUT,'metrics.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
