import pickle, numpy as np, pandas as pd, collections
E=pickle.load(open('/home/claude/pg/work/eicu_stays.pkl','rb')); M=pickle.load(open('/home/claude/pg/work/miiv_stays.pkl','rb'))
print('eicu log',E['log']); print('miiv log',M['log'])
D='/home/claude/pg/data/eicu/eicu-collaborative-research-database-demo-2.0.1/'
inf=pd.read_csv(D+'infusiondrug.csv.gz')
HOR=6
def label_detail(st,h):
    s=st['series']; n=st['hours']; nee=s['nee']; base_n=nee[h]; base_a=len(s['agents'][h]); end=h+HOR
    for k in range(h+1,min(end,n-1)+1):
        if nee[k]>=base_n*1.5 and nee[k]-base_n>=0.05: return 1,'nee',k
        if len(s['agents'][k])>base_a: return 1,'agent',k
    if st['outcome']=='Expired' and st['dischargeHour']<=end+1: return 1,'death',None
    if end<=n-1 or st['dischargeHour']<=end+1: return 0,None,None
    return None,None,None
for name,P in [('eICU',E),('MIMIC',M)]:
    cnt=collections.Counter(); art=collections.Counter(); ex=[]
    for st in P['stays']:
        s=st['series']; d=s['doses']
        # "off" hours: agent previously >0 then 0
        for h in range(1,st['hours']):
            if s['nee'][h]>0:
                y,why,k=label_detail(st,h)
                if y is None: cnt['censored']+=1; continue
                cnt[(y,why)]+=1
                if why=='agent':
                    new=[a for a in s['agents'][k] if a not in s['agents'][h]]
                    prior=[a for a in new if any(d[a][j]>0 for j in range(0,h+1))]
                    if prior: art['agent_previously_on']+=1; ex.append((st['sid'],h,k,new))
                    # count increase where agent identity just swapped?
                if why=='nee':
                    # did the rise come from an agent that had been on before (restart) ?
                    inc=[a for a in d if d[a][k]>d[a][h]]
                    rs=[a for a in inc if d[a][h]==0 and any(d[a][j]>0 for j in range(0,h))]
                    if rs: art['nee_rise_via_restart']+=1
    print(name,dict(cnt)); print('  artefact candidates',dict(art)); print('  examples',ex[:6])
