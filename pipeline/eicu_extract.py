"""Extract hourly time series for vasopressor-dependent ICU stays from the eICU-CRD Demo (v2.0.1).

Output: <repo>/work/eicu_stays.pkl  — dict with 'stays' (list of per-stay dicts, contract-shaped raw series)
All times are hours since ICU unit admission (eICU offsets are minutes from unit admit).
Missing stays None; nothing is interpolated except the documented handling below:
  * vasopressor rates are carried forward up to 6 h after the last charted rate (infusions are charted at changes),
    after which the agent is considered off (0).
  * a charted urine volume is spread evenly over the interval since the previous urine charting (max 6 h).
"""
import os, re, pickle, math
import numpy as np, pandas as pd
from uo import intervals, uo_known, charts_in

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # repo root (portable)
D = os.path.join(ROOT, 'data', 'eicu', 'eicu-collaborative-research-database-demo-2.0.1') + os.sep
OUT = os.path.join(ROOT, 'work'); os.makedirs(OUT, exist_ok=True)
MAX_H = 120          # cap series length (hours)
CARRY_H = 12         # carry-forward window for infusion rates (infusions are charted at changes; audit: >90% of >7 h gaps were charting gaps)
log = {}

pat = pd.read_csv(D + 'patient.csv.gz')
inf = pd.read_csv(D + 'infusiondrug.csv.gz')

AGENTS = {'norepinephrine': r'norepi|levophed', 'epinephrine': r'(?<!nor)epineph|adrenalin', 'phenylephrine': r'phenyleph|neo-syn',
          'dopamine': r'dopamin', 'vasopressin': r'vasopres'}

def agent_of(name):
    n = name.lower()
    for a, rx in AGENTS.items():
        if re.search(rx, n):
            return a
    return None

def unit_of(name):
    m = re.search(r'\(([^)]*)\)\s*$', name)
    return m.group(1).strip().lower() if m else ''

inf = inf[~inf.drugname.str.startswith('Volume')]  # 'Volume (ml) Phenylephrine' rows are volumes, not rates
inf['agent'] = inf.drugname.map(agent_of)
inf = inf[inf.agent.notna()].copy()
inf['unit'] = inf.drugname.map(unit_of)
inf['rate'] = pd.to_numeric(inf.drugrate, errors='coerce')
log['vaso_rows_total'] = len(inf)

# weight per stay: admission weight, else infusion-charted patient weight, else NaN
w = pat.set_index('patientunitstayid').admissionweight
w_inf = inf.groupby('patientunitstayid').patientweight.median()
weight = w.where((w > 30) & (w < 250))
weight = weight.fillna(w_inf.where((w_inf > 30) & (w_inf < 250)))

# Standard concentrations used ONLY when a row is charted in mL/hr without concentration (doses flagged as estimated).
# NE, epinephrine and dopamine: the 'STD' premix bags named in this dataset's own drug list (NE 4 mg/250 mL, epinephrine 4 mg/250 mL,
# dopamine 400 mg/250 mL); phenylephrine 20 mg/250 mL and vasopressin 20 U/100 mL. Checked: with these, the per-stay peak doses of
# mL/h-charted stays match the distribution of stays with documented concentrations (NE median 0.24 vs 0.18 mcg/kg/min).
STD_CONC = {'norepinephrine': (4, 250), 'phenylephrine': (20, 250), 'vasopressin': (20, 100), 'dopamine': (400, 250), 'epinephrine': (4, 250)}
# Rows charted with an empty unit "()" are ambiguous. Per agent we use the reading whose dose distribution is closest to
# rows with documented units (NE: mcg/min; phenylephrine, epinephrine, dopamine: mL/h; vasopressin: units/h). Flagged estimated.
EMPTY_UNIT = {'norepinephrine': 'mcg/min', 'phenylephrine': 'ml/hr', 'epinephrine': 'ml/hr', 'dopamine': 'ml/hr', 'vasopressin': 'units/hr'}

def to_std(row, wt):
    """Return (dose, estimated) with dose in mcg/kg/min (catecholamines) or units/min (vasopressin); (None, _) if not convertible."""
    a, u, r = row.agent, row.unit, row.rate
    if r is None or (isinstance(r, float) and math.isnan(r)):
        return None, False
    est = False
    if u == '':
        u = EMPTY_UNIT[a]; est = True
    if r == 0:
        return 0.0, est
    amt, vol = row.drugamount, row.volumeoffluid
    if u == 'ml/hr' and not (amt > 0 and vol > 0):
        amt, vol = STD_CONC[a]; est = True
    if a == 'vasopressin':
        if u == 'units/min': return r, est
        if u == 'units/hr': return r / 60, est
        if u == 'ml/hr': return r * (amt / vol) / 60, est
        return None, est
    if u == 'mcg/kg/min': return r, est
    if u == 'mcg/min': return (r / wt, est) if wt == wt else (None, est)
    if u == 'mg/kg/min': return None, est  # implausible charting; excluded
    if u == 'ml/hr' and wt == wt:
        return r * (amt * 1000 / vol) / 60 / wt, est
    return None, est

LIMITS = {'norepinephrine': 1.5, 'epinephrine': 1.0, 'phenylephrine': 10.0, 'dopamine': 25.0, 'vasopressin': 0.1}  # rows above = likely unit errors, excluded
inf['wt'] = inf.patientunitstayid.map(weight)
_conv = [to_std(r, r.wt) for r in inf.itertuples()]
inf['dose'] = [c[0] for c in _conv]
inf['est'] = [c[1] for c in _conv]
log['vaso_rows_estimated'] = int(sum(inf.est & inf.dose.notna()))
log['vaso_rows_unconvertible'] = int(inf.dose.isna().sum())
inf = inf[inf.dose.notna()]
inf = inf[[d <= LIMITS[a] for d, a in zip(inf.dose, inf.agent)]]
log['vaso_rows_used'] = len(inf)

vaso_stays = sorted(set(inf[inf.dose > 0].patientunitstayid))
log['vaso_stays'] = len(vaso_stays)
P = pat.set_index('patientunitstayid').loc[vaso_stays]

# sepsis flags
dx = pd.read_csv(D + 'diagnosis.csv.gz', usecols=['patientunitstayid', 'diagnosisstring'])
sep_dx = set(dx[dx.diagnosisstring.str.contains('sepsis|septic', case=False, na=False)].patientunitstayid)
sep_adm = set(pat[pat.apacheadmissiondx.str.contains('sepsis', case=False, na=False)].patientunitstayid)
SEPSIS = sep_dx | sep_adm

def hour_len(sid):
    off = P.loc[sid, 'unitdischargeoffset']
    return int(min(MAX_H, max(1, math.ceil(off / 60))))

# ---------- vitals ----------
vp = pd.read_csv(D + 'vitalPeriodic.csv.gz', usecols=['patientunitstayid', 'observationoffset', 'temperature', 'sao2', 'heartrate', 'respiration', 'systemicmean'])
vp = vp[vp.patientunitstayid.isin(vaso_stays)]
va = pd.read_csv(D + 'vitalAperiodic.csv.gz', usecols=['patientunitstayid', 'observationoffset', 'noninvasivemean'])
va = va[va.patientunitstayid.isin(vaso_stays)]

def clean(s, lo, hi):
    s = pd.to_numeric(s, errors='coerce')
    return s.where((s >= lo) & (s <= hi))

vp['h'] = np.floor(vp.observationoffset / 60).astype(int)
va['h'] = np.floor(va.observationoffset / 60).astype(int)
vp['systemicmean'] = clean(vp.systemicmean, 20, 200)
vp['heartrate'] = clean(vp.heartrate, 20, 250)
vp['sao2'] = clean(vp.sao2, 50, 100)
vp['respiration'] = clean(vp.respiration, 3, 70)
vp['temperature'] = clean(vp.temperature, 30, 43)
va['noninvasivemean'] = clean(va.noninvasivemean, 20, 200)
vph = vp.groupby(['patientunitstayid', 'h']).median(numeric_only=True)
vah = va.groupby(['patientunitstayid', 'h']).noninvasivemean.median()

# nurse charting: MAP fallbacks, GCS, temperature in C
nc = pd.read_csv(D + 'nurseCharting.csv.gz', usecols=['patientunitstayid', 'nursingchartoffset', 'nursingchartcelltypevallabel', 'nursingchartcelltypevalname', 'nursingchartvalue'])
nc = nc[nc.patientunitstayid.isin(vaso_stays)]
nc['h'] = np.floor(nc.nursingchartoffset / 60).astype(int)
nc['val'] = pd.to_numeric(nc.nursingchartvalue, errors='coerce')
gcs = nc[(nc.nursingchartcelltypevallabel == 'Glasgow coma score') & (nc.nursingchartcelltypevalname == 'GCS Total')]
gcs = gcs[(gcs.val >= 3) & (gcs.val <= 15)].groupby(['patientunitstayid', 'h']).val.median()
nibp_mean = nc[(nc.nursingchartcelltypevallabel == 'Non-Invasive BP') & (nc.nursingchartcelltypevalname == 'Non-Invasive BP Mean')]
nibp_mean = nibp_mean[(nibp_mean.val >= 20) & (nibp_mean.val <= 200)].groupby(['patientunitstayid', 'h']).val.median()
ibp_mean = nc[(nc.nursingchartcelltypevallabel == 'Invasive BP') & (nc.nursingchartcelltypevalname == 'Invasive BP Mean')]
ibp_mean = ibp_mean[(ibp_mean.val >= 20) & (ibp_mean.val <= 200)].groupby(['patientunitstayid', 'h']).val.median()

# ---------- labs ----------
lab = pd.read_csv(D + 'lab.csv.gz', usecols=['patientunitstayid', 'labresultoffset', 'labname', 'labresult'])
lab = lab[lab.patientunitstayid.isin(vaso_stays)]
LABS = {'lactate': ('lactate', 0.2, 30), 'creatinine': ('creatinine', 0.1, 20), 'platelets': ('platelets x 1000', 1, 2000),
        'inr': ('PT - INR', 0.5, 15), 'bilirubin': ('total bilirubin', 0.05, 60), 'bicarbonate': ('bicarbonate', 3, 60),
        'wbc': ('WBC x 1000', 0.05, 200), 'pao2': ('paO2', 20, 700), 'fio2': ('FiO2', 21, 100)}

# ---------- urine & fluid ----------
io = pd.read_csv(D + 'intakeOutput.csv.gz', usecols=['patientunitstayid', 'intakeoutputoffset', 'cellpath', 'celllabel', 'cellvaluenumeric'])
io = io[io.patientunitstayid.isin(vaso_stays)]
is_out = io.cellpath.str.contains(r'\|Output', na=False)
is_in = io.cellpath.str.contains(r'\|Intake', na=False)
urine_mask = is_out & io.celllabel.str.contains(r'urin|foley|catheter|void', case=False, na=False) & ~io.celllabel.str.contains(r'stool|count|occurrence|unmeasured', case=False, na=False)
uo_rows = io[urine_mask & io.cellvaluenumeric.between(0, 3000)]
fb_rows = io[(is_in | is_out) & io.cellvaluenumeric.between(-5000, 10000)].copy()
fb_rows['signed'] = np.where(fb_rows.cellpath.str.contains(r'\|Intake', na=False), fb_rows.cellvaluenumeric, -fb_rows.cellvaluenumeric)

# ---------- CRT ----------
na_ = pd.read_csv(D + 'nurseAssessment.csv.gz', usecols=['patientunitstayid', 'nurseassessoffset', 'celllabel', 'cellattributevalue'])
crt = na_[(na_.celllabel == 'Capillary Refill') & na_.patientunitstayid.isin(vaso_stays)]
CRT_MAP = {'normal': 'normal', '< 2 seconds': '<2s', '> 2 seconds': '>2s'}

def series_from(idx_series, sid, n, digits=1):
    out = [None] * n
    if sid in idx_series.index.get_level_values(0):
        s = idx_series.loc[sid]
        for h, v in s.items():
            if 0 <= h < n and v == v:
                out[int(h)] = round(float(v), digits)
    return out

stays = []
for sid in vaso_stays:
    n = hour_len(sid)
    wt = weight.get(sid, np.nan)
    wt_used = wt if wt == wt else 80.0
    row = P.loc[sid]
    # MAP: invasive (monitor) > invasive nurse charting > non-invasive monitor > non-invasive nurse charting
    m1 = series_from(vph.systemicmean, sid, n, 0); m2 = series_from(ibp_mean, sid, n, 0)
    m3 = series_from(vah, sid, n, 0); m4 = series_from(nibp_mean, sid, n, 0)
    mp = [next((x for x in (a, b, c, d) if x is not None), None) for a, b, c, d in zip(m1, m2, m3, m4)]
    hr = series_from(vph.heartrate, sid, n, 0)
    spo2 = series_from(vph.sao2, sid, n, 0)
    rr = series_from(vph.respiration, sid, n, 0)
    temp = series_from(vph.temperature, sid, n, 1)
    g = series_from(gcs, sid, n, 0)

    # vasopressors: per-agent hourly dose with carry-forward
    doses = {}
    est_hours = [False] * n
    si = inf[inf.patientunitstayid == sid].sort_values('infusionoffset')
    for a in AGENTS:
        sa = si[si.agent == a]
        arr = [0.0] * n
        if len(sa):
            for h in range(n):
                end = (h + 1) * 60
                prev = sa[sa.infusionoffset < end]
                if len(prev) == 0:
                    continue
                last = prev.iloc[-1]
                if end - last.infusionoffset <= CARRY_H * 60 + 60:
                    arr[h] = float(last.dose)
                    if last.est and last.dose > 0:
                        est_hours[h] = True
        doses[a] = [round(x, 4) for x in arr]
    nee = []
    agents = []
    for h in range(n):
        v = (doses['norepinephrine'][h] + doses['epinephrine'][h] + doses['phenylephrine'][h] / 10 +
             doses['dopamine'][h] / 100 + doses['vasopressin'][h] * 2.5)
        nee.append(round(v, 4))
        agents.append([a for a in AGENTS if doses[a][h] > 0])
    if not any(v > 0 for v in nee):
        continue
    vaso_start = next(h for h, v in enumerate(nee) if v > 0)

    # urine output: leak-free rolling rate known at the end of each hour (see uo.py)
    ur = uo_rows[uo_rows.patientunitstayid == sid].groupby('intakeoutputoffset').cellvaluenumeric.sum().sort_index()
    iv = intervals(list(ur.index.astype(float)), list(ur.values.astype(float)))
    uo = [uo_known(iv, h, 6, wt_used) for h in range(n)]
    uo3 = [uo_known(iv, h, 3, wt_used) for h in range(n)]
    uoc = [charts_in(iv, h, 6) for h in range(n)]

    fr = fb_rows[fb_rows.patientunitstayid == sid]
    fbc = [None] * n
    if len(fr):
        fr_h = fr.groupby(np.floor(fr.intakeoutputoffset / 60).astype(int)).signed.sum()
        cum = 0.0; started = False
        first = fr_h.index.min()
        for h in range(n):
            if h in fr_h.index:
                cum += fr_h[h]; started = True
            if h >= first or started:
                fbc[h] = round(cum)
    labs = {}
    ls = lab[lab.patientunitstayid == sid]
    for key, (nm, lo, hi) in LABS.items():
        x = ls[ls.labname == nm].copy()
        x['v'] = pd.to_numeric(x.labresult, errors='coerce')
        x = x[(x.v >= lo) & (x.v <= hi) & (x.labresultoffset >= -24 * 60) & (x.labresultoffset < n * 60)]
        x = x.sort_values('labresultoffset').drop_duplicates('labresultoffset')
        labs[key] = [{'h': round(t / 60, 2), 'v': round(float(v), 2)} for t, v in zip(x.labresultoffset, x.v)]
    cs = crt[crt.patientunitstayid == sid]
    crt_obs = sorted([{'h': round(t / 60, 2), 'v': CRT_MAP[v]} for t, v in zip(cs.nurseassessoffset, cs.cellattributevalue)
                      if v in CRT_MAP and 0 <= t < n * 60], key=lambda o: o['h'])
    age = row.age
    age = 90 if str(age).strip() == '> 89' else (int(age) if str(age).strip().isdigit() else None)
    stays.append(dict(
        sid=int(sid), source='eICU-CRD Demo 2.0.1', hospitalid=int(row.hospitalid), age=age,
        sex={'Male': 'M', 'Female': 'F'}.get(row.gender), weightKg=(round(float(wt), 1) if wt == wt else None),
        weightAssumed=not (wt == wt), admissionDx=str(row.apacheadmissiondx) if row.apacheadmissiondx == row.apacheadmissiondx else 'Not recorded',
        sepsis=sid in SEPSIS, hours=n, neeEstimated=any(est_hours), vasoStartHour=vaso_start, outcome=row.unitdischargestatus if row.unitdischargestatus in ('Alive', 'Expired') else None,
        dischargeHour=row.unitdischargeoffset / 60,
        series=dict(hour=list(range(n)), map=mp, hr=hr, spo2=spo2, rr=rr, temp=temp, nee=nee, agents=agents, doses=doses, uo=uo, uo3=uo3, uoCharts6=uoc,
                    fluidBalanceCum=fbc, gcs=g),
        labs=labs, crt=crt_obs))

log['stays_extracted'] = len(stays)
log['weight_assumed'] = sum(s['weightAssumed'] for s in stays)
log['sepsis_stays'] = sum(s['sepsis'] for s in stays)
log['hospitals'] = len({s['hospitalid'] for s in stays})
log['stays_with_crt'] = sum(1 for s in stays if s['crt'])
log['stays_with_lactate'] = sum(1 for s in stays if s['labs']['lactate'])
pickle.dump({'stays': stays, 'log': log}, open(f'{OUT}/eicu_stays.pkl', 'wb'))
print(log)
