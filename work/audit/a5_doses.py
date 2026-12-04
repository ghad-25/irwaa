import pickle, numpy as np, pandas as pd
E=pickle.load(open('/home/claude/pg/work/eicu_stays.pkl','rb')); S={s['sid']:s for s in E['stays']}
D='/home/claude/pg/data/eicu/eicu-collaborative-research-database-demo-2.0.1/'
inf=pd.read_csv(D+'infusiondrug.csv.gz'); pat=pd.read_csv(D+'patient.csv.gz').set_index('patientunitstayid')
vol=inf[inf.drugname.str.startswith('Volume (ml) Phenyl')].patientunitstayid.unique()
print('Volume-phenyl stays in cohort',[ (v, v in S) for v in vol])
for v in vol:
    if v in S:
        s=S[v]; ph=s['series']['doses']['phenylephrine']; print(v,'phenyl max',max(ph),'hours with phenyl',sum(x>0 for x in ph),'peakNEE',max(s['series']['nee']))
        r=inf[(inf.patientunitstayid==v)&inf.drugname.str.contains('henyl')].sort_values('infusionoffset')[['infusionoffset','drugname','drugrate']]
        print(r.head(12).to_string())
emp=inf[inf.drugname.isin(['Norepinephrine ()','Vasopressin ()','Dopamine ()','Epinephrine ()','Norepinephrine','Vasopressin'])].patientunitstayid.unique()
print('stays with empty-unit rows in cohort',sum(e in S for e in emp))
def show(sid,agent,hours):
    s=S[sid]; raw=inf[(inf.patientunitstayid==sid)&inf.drugname.str.contains(agent[:6],case=False)].sort_values('infusionoffset')
    print(f'\n== {sid} hosp {pat.loc[sid,"hospitalid"]} wt adm {pat.loc[sid,"admissionweight"]} weightKg {s["weightKg"]} agent {agent}')
    print(raw[['infusionoffset','drugname','drugrate','drugamount','volumeoffluid','patientweight']].head(14).to_string(index=False))
    print('hourly',[(h,s['series']['doses'][agent][h]) for h in hours])
    return s
import random
# pick examples
def pick(nm):
    ids=[i for i in inf[inf.drugname==nm].patientunitstayid.unique() if i in S]; return ids[0] if ids else None
for nm,ag in [('Norepinephrine (ml/hr)','norepinephrine'),('Norepinephrine (mcg/min)','norepinephrine'),('Norepinephrine ()','norepinephrine'),('Vasopressin (units/min)','vasopressin'),('Vasopressin ()','vasopressin'),('Vasopressin (ml/hr)','vasopressin')]:
    sid=pick(nm); show(sid,ag,range(0,10))
