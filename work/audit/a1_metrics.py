import json,glob,numpy as np
from sklearn.metrics import roc_auc_score, average_precision_score
D='/home/claude/pg/work/audit/out_v3/'
M=json.load(open(D+'metrics.json'))
for src,key in [('E','internal'),('M','external')]:
    y=[];p=[];sids=[];mids={}
    for f in glob.glob(D+f'patients/{src}-*.json'):
        d=json.load(open(f)); mids[d['model']['modelId']]=mids.get(d['model']['modelId'],0)+1
        for r,l in zip(d['model']['risk'],d['model']['label']):
            if r is not None and l is not None: y.append(l);p.append(r);sids.append(d['id'])
    y=np.array(y);p=np.array(p)
    thr=M['internal']['atThreshold']['threshold']
    b=p>=thr; tp=(b&(y==1)).sum(); print(src,key,'n',len(y),'pos',y.sum(),'pts',len(set(sids)),'auroc',round(roc_auc_score(y,p),3),'auprc',round(average_precision_score(y,p),3),
      'sens',round(tp/y.sum(),3),'spec',round(((~b)&(y==0)).sum()/(y==0).sum(),3),'| metrics:',M[key]['nHours'],M[key]['nPositive'],M[key]['auroc'],M[key]['auprc'],M[key]['atThreshold']['sensitivity'],M[key]['atThreshold']['specificity'])
    print('  modelIds',mids)
