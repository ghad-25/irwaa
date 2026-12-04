from common import *
import math
def pred_tree(node,x):
    while 'leaf_value' not in node:
        v=x[node['split_feature']]
        if v is None or (isinstance(v,float) and math.isnan(v)):
            # LightGBM: missing_type NaN -> default_left; missing_type None -> NaN treated as 0
            if node['missing_type']=='NaN': node=node['left_child'] if node['default_left'] else node['right_child']; continue
            v=0.0
        node=node['left_child'] if v<=node['threshold'] else node['right_child']
    return node['leaf_value']
def predict(trees,x): s=sum(pred_tree(t,x) for t in trees); return 1/(1+math.exp(-s))
worst=[];cnt=0;diffs=[]
thr=MODEL['threshold']['value']; flips=0;tot=0
for src in 'EM':
  for d in load(src):
    mid=d['model']['modelId']; trees=MODEL['trees'] if mid=='final' else MODEL['foldModels'][mid]['trees']
    for h,r in enumerate(d['model']['risk']):
        if r is None: continue
        p=predict(trees,d['model']['features'][h]); diffs.append(abs(p-r)); tot+=1
        if (p>=thr)!=(r>=thr): flips+=1
        if abs(p-r)>0.01: worst.append((round(abs(p-r),4),d['id'],h,r,round(p,4)))
diffs=np.array(diffs); print('n',tot,'max diff',diffs.max(),'>0.001',(diffs>0.001).sum(),'>0.01',(diffs>0.01).sum(),'alert flips',flips)
print(sorted(worst)[-5:])
# missing types used
import collections
c=collections.Counter()
def walk(n):
    if 'leaf_value' in n: return
    c[(n['missing_type'],n['default_left'])]+=1; walk(n['left_child']); walk(n['right_child'])
for t in MODEL['trees']: walk(t)
print(c)
