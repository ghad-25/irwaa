"""Extract hourly series for vasopressor-dependent ICU stays from the MIMIC-IV Clinical Database Demo v2.2 (external test set).
Same output structure as eicu_extract.py. Hours since ICU intime."""
import os, math, pickle
import numpy as np, pandas as pd
from uo import intervals, uo_known, charts_in

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # repo root (portable)
D = os.path.join(ROOT, 'data', 'miiv', 'mimic-iv-clinical-database-demo-2.2') + os.sep
OUT = os.path.join(ROOT, 'work'); os.makedirs(OUT, exist_ok=True)
MAX_H = 120
log = {}

st = pd.read_csv(D + 'icu/icustays.csv.gz', parse_dates=['intime', 'outtime'])
adm = pd.read_csv(D + 'hosp/admissions.csv.gz', parse_dates=['deathtime'])
pts = pd.read_csv(D + 'hosp/patients.csv.gz')
ie = pd.read_csv(D + 'icu/inputevents.csv.gz', parse_dates=['starttime', 'endtime'])
VASO = {221906: 'norepinephrine', 221289: 'epinephrine', 221749: 'phenylephrine', 222315: 'vasopressin', 221662: 'dopamine'}
AG = ['norepinephrine', 'epinephrine', 'phenylephrine', 'dopamine', 'vasopressin']
v = ie[ie.itemid.isin(VASO) & ie.rate.notna()].copy()
v['agent'] = v.itemid.map(VASO)
v['dose'] = np.where(v.agent == 'vasopressin', v.rate / 60.0, v.rate)  # units/hour -> units/min; others already mcg/kg/min
LIMITS = {'norepinephrine': 1.5, 'epinephrine': 1.0, 'phenylephrine': 10.0, 'dopamine': 25.0, 'vasopressin': 0.1}  # same caps as eICU
v = v[[d <= LIMITS[a] for d, a in zip(v.dose, v.agent)]]
v = v[(v.endtime - v.starttime) >= pd.Timedelta(minutes=15)]  # very short rows (<15 min) are bolus-like spikes
vaso_stays = sorted(v.stay_id.unique())
log['vaso_stays'] = len(vaso_stays)

ce = pd.read_csv(D + 'icu/chartevents.csv.gz', usecols=['stay_id', 'charttime', 'itemid', 'value', 'valuenum'], parse_dates=['charttime'])
ce = ce[ce.stay_id.isin(vaso_stays)]
oe = pd.read_csv(D + 'icu/outputevents.csv.gz', parse_dates=['charttime'])
oe = oe[oe.stay_id.isin(vaso_stays)]
le = pd.read_csv(D + 'hosp/labevents.csv.gz', usecols=['hadm_id', 'itemid', 'charttime', 'storetime', 'valuenum'], parse_dates=['charttime', 'storetime'])
le['charttime'] = le.storetime.fillna(le.charttime)  # time the result became available
dx = pd.read_csv(D + 'hosp/diagnoses_icd.csv.gz'); dd = pd.read_csv(D + 'hosp/d_icd_diagnoses.csv.gz')
dx = dx.merge(dd, on=['icd_code', 'icd_version'], how='left')
SEP_CODES = ('A40', 'A41', 'R6520', 'R6521', '99591', '99592', '78552')
sep_hadm = set(dx[dx.icd_code.astype(str).str.startswith(SEP_CODES)].hadm_id)
LABS = {'lactate': (50813, 0.2, 30), 'creatinine': (50912, 0.1, 20), 'platelets': (51265, 1, 2000), 'inr': (51237, 0.5, 15),
        'bilirubin': (50885, 0.05, 60), 'bicarbonate': (50882, 3, 60), 'wbc': (51301, 0.05, 200), 'pao2': (50821, 20, 700), 'fio2': (50816, 21, 100)}
URINE = [226559, 226560, 226561, 226584, 226563, 226564, 226565, 226567, 226557, 226558]

stays = []
for sid in vaso_stays:
    s = st[st.stay_id == sid].iloc[0]
    t0 = s.intime
    n = int(min(MAX_H, max(1, math.ceil((s.outtime - t0).total_seconds() / 3600))))
    H = lambda t: (t - t0).total_seconds() / 3600.0
    c = ce[ce.stay_id == sid].copy(); c['h'] = np.floor((c.charttime - t0).dt.total_seconds() / 3600).astype(int)
    c = c[(c.h >= 0) & (c.h < n)]

    def hourly(items, lo, hi, digits=0, conv=None):
        x = c[c.itemid.isin(items)].copy()
        if conv: x['valuenum'] = conv(x)
        x = x[(x.valuenum >= lo) & (x.valuenum <= hi)]
        g = x.groupby('h').valuenum.median()
        return [round(float(g[h]), digits) if h in g.index else None for h in range(n)]
    art = hourly([220052, 225312], 20, 200); nibp = hourly([220181], 20, 200)
    mp = [a if a is not None else b for a, b in zip(art, nibp)]
    hr = hourly([220045], 20, 250); spo2 = hourly([220277], 50, 100); rr = hourly([220210], 3, 70)
    tc = hourly([223762], 30, 43, 1)
    tf = hourly([223761], 86, 110, 1)
    temp = [a if a is not None else (round((b - 32) * 5 / 9, 1) if b is not None else None) for a, b in zip(tc, tf)]
    gx = c[c.itemid.isin([220739, 223900, 223901])].groupby(['h', 'itemid']).valuenum.min().unstack()
    gcs = [None] * n
    if gx.shape[1] == 3:
        for h, r in gx.dropna().iterrows():
            gcs[int(h)] = float(r.sum())
    # vasopressors: dose active at end of each hour (latest-starting interval overlapping the hour end)
    sv = v[v.stay_id == sid]
    doses = {a: [0.0] * n for a in AG}
    for a in AG:
        sa = sv[sv.agent == a]
        for h in range(n):
            tend = t0 + pd.Timedelta(hours=h + 1)
            act = sa[(sa.starttime < tend) & (sa.endtime >= tend - pd.Timedelta(hours=1))]
            if len(act):
                doses[a][h] = round(float(act.sort_values('starttime').iloc[-1].dose), 4)
    nee = [round(doses['norepinephrine'][h] + doses['epinephrine'][h] + doses['phenylephrine'][h] / 10 + doses['dopamine'][h] / 100 + doses['vasopressin'][h] * 2.5, 4) for h in range(n)]
    agents = [[a for a in AG if doses[a][h] > 0] for h in range(n)]
    if not any(x > 0 for x in nee):
        continue
    wts = sv.patientweight.dropna()
    wt = float(wts.median()) if len(wts) else np.nan
    wt_used = wt if wt == wt else 80.0
    # urine
    so = oe[oe.stay_id == sid]
    ur = so[so.itemid.isin(URINE)].groupby('charttime').value.sum().sort_index()
    iv = intervals([(t - t0).total_seconds() / 60 for t in ur.index], list(ur.values.astype(float)))
    uo = [uo_known(iv, h, 6, wt_used) for h in range(n)]
    uo3 = [uo_known(iv, h, 3, wt_used) for h in range(n)]
    uoc = [charts_in(iv, h, 6) for h in range(n)]
    # fluid balance (ml inputs by start hour minus all outputs)
    si = ie[(ie.stay_id == sid) & (ie.amountuom.str.lower() == 'ml')]
    inh = si.groupby(np.floor((si.starttime - t0).dt.total_seconds() / 3600).astype(int)).amount.sum()
    outh = so.groupby(np.floor((so.charttime - t0).dt.total_seconds() / 3600).astype(int)).value.sum()
    first = min([x for x in [inh.index.min() if len(inh) else None, outh.index.min() if len(outh) else None] if x is not None], default=None)
    fbc = [None] * n; cum = 0.0
    for h in range(n):
        cum += float(inh.get(h, 0)) - float(outh.get(h, 0))
        if first is not None and h >= first:
            fbc[h] = round(cum)
    labs = {}
    ls = le[le.hadm_id == s.hadm_id]
    for key, (iid, lo, hi) in LABS.items():
        x = ls[(ls.itemid == iid) & ls.valuenum.between(lo, hi)].copy()
        x['h'] = (x.charttime - t0).dt.total_seconds() / 3600
        x = x[(x.h >= -24) & (x.h < n)].sort_values('h').drop_duplicates('h')
        labs[key] = [{'h': round(float(h), 2), 'v': round(float(val), 2)} for h, val in zip(x.h, x.valuenum)]
    cr = c[c.itemid.isin([223951, 224308])]
    crt = []
    for t, val in zip(cr.charttime, cr.value):
        hh = round(H(t), 2)
        if isinstance(val, str):
            crt.append({'h': hh, 'v': 'normal' if val.startswith('Normal') else '>2s'})
    crt = sorted({(o['h'], o['v']): o for o in crt}.values(), key=lambda o: o['h'])
    p = pts[pts.subject_id == s.subject_id].iloc[0]
    a = adm[adm.hadm_id == s.hadm_id].iloc[0]
    died = (a.deathtime == a.deathtime) and (a.deathtime <= s.outtime + pd.Timedelta(hours=6))
    d1 = dx[(dx.hadm_id == s.hadm_id)].sort_values('seq_num')
    dxt = str(d1.iloc[0].long_title) if len(d1) else 'Not recorded'
    stays.append(dict(
        sid=int(sid), source='MIMIC-IV Demo 2.2', hospitalid=-1, age=int(p.anchor_age), sex=p.gender if p.gender in ('M', 'F') else None,
        weightKg=(round(wt, 1) if wt == wt else None), weightAssumed=not (wt == wt), admissionDx=dxt, sepsis=s.hadm_id in sep_hadm,
        hours=n, neeEstimated=False, vasoStartHour=next(h for h, x in enumerate(nee) if x > 0), outcome='Expired' if died else 'Alive',
        dischargeHour=(s.outtime - t0).total_seconds() / 3600,
        series=dict(hour=list(range(n)), map=mp, hr=hr, spo2=spo2, rr=rr, temp=temp, nee=nee, agents=agents, doses=doses, uo=uo, uo3=uo3, uoCharts6=uoc,
                    fluidBalanceCum=fbc, gcs=gcs),
        labs=labs, crt=crt))
log['stays_extracted'] = len(stays); log['sepsis'] = sum(x['sepsis'] for x in stays)
log['with_crt'] = sum(1 for x in stays if x['crt']); log['with_lactate'] = sum(1 for x in stays if x['labs']['lactate'])
pickle.dump({'stays': stays, 'log': log}, open(f'{OUT}/miiv_stays.pkl', 'wb'))
print(log)
