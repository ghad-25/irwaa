"""Features, labels, model training (grouped CV by hospital), evaluation, SHAP and JSON export for the web platform."""
import json, math, os, pickle, datetime
import numpy as np, pandas as pd, lightgbm as lgb
from sklearn.metrics import roc_auc_score, average_precision_score, brier_score_loss, roc_curve, precision_recall_curve
from sklearn.model_selection import GroupKFold
from rules import evaluate, RULE_IDS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # repo root (portable)
W = os.path.join(ROOT, 'work'); OUT = os.path.join(ROOT, 'out', 'data'); os.makedirs(W, exist_ok=True)
os.makedirs(OUT + '/patients', exist_ok=True)
HORIZON = 6
RNG = np.random.default_rng(7)

eicu = pickle.load(open(f'{W}/eicu_stays.pkl', 'rb'))
miiv = pickle.load(open(f'{W}/miiv_stays.pkl', 'rb'))

FEATURES = ['map', 'map_min6', 'map_mean6', 'map_slope6', 'hr', 'hr_delta6', 'spo2', 'rr', 'temp',
            'nee', 'nee_delta3', 'nee_delta6', 'nee_ratio6', 'n_agents', 'vasopressin_on', 'hours_on_vaso',
            'map_per_nee', 'map_per_nee_ratio6', 'uo_mean3', 'uo_mean6', 'uo_charted6',
            'lactate_last', 'lactate_age', 'lactate_delta', 'creat_last', 'creat_delta24', 'platelets_last', 'bili_last',
            'bicarb_last', 'wbc_last', 'inr_last', 'pf_ratio', 'crt_delayed', 'crt_age', 'gcs', 'fluid_cum', 'age', 'hour']
LABELS = {
    'map': ('MAP (current hour)', 'الضغط الشرياني المتوسط (الساعة الحالية)', 'mmHg'),
    'map_min6': ('Lowest MAP, last 6 h', 'أدنى ضغط متوسط خلال 6 ساعات', 'mmHg'),
    'map_mean6': ('Mean MAP, last 6 h', 'متوسط الضغط خلال 6 ساعات', 'mmHg'),
    'map_slope6': ('MAP trend, last 6 h', 'اتجاه الضغط خلال 6 ساعات', 'mmHg/h'),
    'hr': ('Heart rate', 'نبض القلب', 'bpm'), 'hr_delta6': ('Heart-rate change, 6 h', 'تغير النبض خلال 6 ساعات', 'bpm'),
    'spo2': ('SpO2', 'تشبع الأكسجين', '%'), 'rr': ('Respiratory rate', 'معدل التنفس', '/min'), 'temp': ('Temperature', 'الحرارة', '°C'),
    'nee': ('Vasopressor dose (NEE)', 'جرعة الرافعات (NEE)', 'mcg/kg/min'),
    'nee_delta3': ('NEE change, 3 h', 'تغير الجرعة خلال 3 ساعات', 'mcg/kg/min'),
    'nee_delta6': ('NEE change, 6 h', 'تغير الجرعة خلال 6 ساعات', 'mcg/kg/min'),
    'nee_ratio6': ('NEE now vs 6 h ago', 'الجرعة الآن مقارنة بقبل 6 ساعات', '×'),
    'n_agents': ('Number of vasopressors', 'عدد الرافعات', ''), 'vasopressin_on': ('Vasopressin running', 'فازوبريسين يعمل', ''),
    'hours_on_vaso': ('Hours on vasopressors', 'ساعات على الرافعات', 'h'),
    'map_per_nee': ('Pressure cost (MAP per NEE)', 'ثمن الضغط (MAP لكل وحدة NEE)', 'mmHg per mcg/kg/min'),
    'map_per_nee_ratio6': ('Pressure-cost change, 6 h', 'تغير ثمن الضغط خلال 6 ساعات', '×'),
    'uo_mean3': ('Urine output, last 3 h', 'كمية البول خلال 3 ساعات', 'mL/kg/h'),
    'uo_mean6': ('Urine output, last 6 h', 'كمية البول خلال 6 ساعات', 'mL/kg/h'),
    'uo_charted6': ('Urine charts in last 6 h', 'عدد مرات توثيق البول خلال 6 ساعات', ''),
    'lactate_last': ('Last lactate', 'آخر لاكتات', 'mmol/L'), 'lactate_age': ('Hours since lactate', 'ساعات منذ آخر لاكتات', 'h'),
    'lactate_delta': ('Lactate change vs previous', 'تغير اللاكتات عن السابق', 'mmol/L'),
    'creat_last': ('Creatinine', 'الكرياتينين', 'mg/dL'), 'creat_delta24': ('Creatinine change, 24 h', 'تغير الكرياتينين خلال 24 ساعة', 'mg/dL'),
    'platelets_last': ('Platelets', 'الصفائح', '×10⁹/L'), 'bili_last': ('Bilirubin', 'البيليروبين', 'mg/dL'),
    'bicarb_last': ('Bicarbonate', 'البيكربونات', 'mmol/L'), 'wbc_last': ('WBC', 'كريات الدم البيضاء', '×10⁹/L'),
    'inr_last': ('INR', 'INR', ''), 'pf_ratio': ('PaO2/FiO2', 'نسبة PaO2/FiO2', 'mmHg'),
    'crt_delayed': ('Capillary refill delayed', 'زمن امتلاء الشعيرات متأخر', ''), 'crt_age': ('Hours since CRT check', 'ساعات منذ فحص CRT', 'h'),
    'gcs': ('GCS', 'مقياس غلاسكو', ''), 'fluid_cum': ('Cumulative fluid balance', 'توازن السوائل التراكمي', 'mL'),
    'age': ('Age', 'العمر', 'y'), 'hour': ('Hours since ICU admission', 'ساعات منذ الدخول للعناية', 'h'),
}


def last_obs(obs, h, window=None):
    c = [o for o in obs if o['h'] < h + 1 and (window is None or o['h'] >= h + 1 - window)]
    return c[-1] if c else None


def slope(vals):
    pts = [(i, v) for i, v in enumerate(vals) if v is not None]
    if len(pts) < 3:
        return None
    x = np.array([p[0] for p in pts], float); y = np.array([p[1] for p in pts], float)
    return float(np.polyfit(x, y, 1)[0])


def mean_nn(vals, k=1):
    v = [x for x in vals if x is not None]
    return (sum(v) / len(v)) if len(v) >= k else None


def features(st, h):
    s = st['series']; L = st['labs']
    mp, nee = s['map'], s['nee']
    f = {}
    f['map'] = mp[h]
    w6 = mp[max(0, h - 5):h + 1]
    nn = [x for x in w6 if x is not None]
    f['map_min6'] = min(nn) if nn else None
    f['map_mean6'] = mean_nn(w6)
    f['map_slope6'] = slope(w6)
    f['hr'] = s['hr'][h]
    hr6 = s['hr'][h - 6] if h >= 6 else None
    f['hr_delta6'] = (s['hr'][h] - hr6) if (s['hr'][h] is not None and hr6 is not None) else None
    f['spo2'], f['rr'], f['temp'] = s['spo2'][h], s['rr'][h], s['temp'][h]
    f['nee'] = nee[h]
    f['nee_delta3'] = nee[h] - nee[h - 3] if h >= 3 else None
    f['nee_delta6'] = nee[h] - nee[h - 6] if h >= 6 else None
    f['nee_ratio6'] = (min(nee[h] / nee[h - 6], 10) if nee[h - 6] > 0 else (10.0 if nee[h] > 0 else None)) if h >= 6 else None
    f['n_agents'] = len(s['agents'][h])
    f['vasopressin_on'] = 1 if 'vasopressin' in s['agents'][h] else 0
    f['hours_on_vaso'] = sum(1 for x in nee[:h + 1] if x > 0)
    f['map_per_nee'] = (mp[h] / nee[h]) if (mp[h] is not None and nee[h] > 0) else None
    if h >= 6 and mp[h] is not None and mp[h - 6] is not None and nee[h] > 0 and nee[h - 6] > 0:
        f['map_per_nee_ratio6'] = (mp[h] / nee[h]) / (mp[h - 6] / nee[h - 6])
    else:
        f['map_per_nee_ratio6'] = None
    f['uo_mean3'] = s['uo3'][h]
    f['uo_mean6'] = s['uo'][h]
    f['uo_charted6'] = s['uoCharts6'][h]
    lac = last_obs(L['lactate'], h)
    f['lactate_last'] = lac['v'] if lac else None
    f['lactate_age'] = (h + 1 - lac['h']) if lac else None
    if lac:
        prev = [o for o in L['lactate'] if o['h'] < lac['h']]
        f['lactate_delta'] = (lac['v'] - prev[-1]['v']) if prev else None
    else:
        f['lactate_delta'] = None
    cr = last_obs(L['creatinine'], h)
    f['creat_last'] = cr['v'] if cr else None
    cr24 = last_obs(L['creatinine'], h - 24) if cr else None
    f['creat_delta24'] = (cr['v'] - cr24['v']) if (cr and cr24) else None
    for key, lk in [('platelets_last', 'platelets'), ('bili_last', 'bilirubin'), ('bicarb_last', 'bicarbonate'), ('wbc_last', 'wbc'), ('inr_last', 'inr')]:
        o = last_obs(L[lk], h)
        f[key] = o['v'] if o else None
    pa, fi = last_obs(L['pao2'], h, 24), last_obs(L['fio2'], h, 24)
    f['pf_ratio'] = (pa['v'] / (fi['v'] / 100.0)) if (pa and fi and abs(pa['h'] - fi['h']) <= 2) else None
    c = last_obs(st['crt'], h)
    f['crt_delayed'] = (1 if c['v'] == '>2s' else 0) if c else None
    f['crt_age'] = (h + 1 - c['h']) if c else None
    f['gcs'] = s['gcs'][h]
    f['fluid_cum'] = s['fluidBalanceCum'][h]
    f['age'] = st['age']
    f['hour'] = h
    return [None if (v is None or (isinstance(v, float) and math.isnan(v))) else float(v) for v in (f[k] for k in FEATURES)]


def label(st, h):
    """1 if within (h, h+6]: NEE rises >=50% and >=0.05 mcg/kg/min above the current dose, or a new vasopressor agent is added.
    0 if neither happens and the window is fully observed or the patient leaves the ICU alive.
    None (excluded) if the window is truncated by the series cap, or the patient dies in the window without escalation
    (often withdrawal of support / comfort care, where de-escalation is not a sign of improvement)."""
    s = st['series']; n = st['hours']; nee = s['nee']
    base_n, base_a = nee[h], len(s['agents'][h])
    end = h + HORIZON
    for k in range(h + 1, min(end, n - 1) + 1):
        if nee[k] >= base_n * 1.5 and nee[k] - base_n >= 0.05:
            return 1
        if len(s['agents'][k]) > base_a:
            return 1
    if st['outcome'] == 'Expired' and st['dischargeHour'] <= end + 1:
        return None
    if end <= n - 1 or st['dischargeHour'] <= end + 1:
        return 0
    return None


def table(stays):
    rows = []
    for st in stays:
        for h in range(st['hours']):
            if st['series']['nee'][h] > 0 and h >= 1:
                y = label(st, h)
                rows.append(dict(sid=st['sid'], hosp=st['hospitalid'], h=h, y=y, X=[None if v is None else round(v, 4) for v in features(st, h)]))
    return rows


E = table(eicu['stays']); M = table(miiv['stays'])
dfE = pd.DataFrame(E); dfM = pd.DataFrame(M)
dfE = dfE[dfE.y.notna()].reset_index(drop=True); dfM = dfM[dfM.y.notna()].reset_index(drop=True)
XE = np.array([[np.nan if v is None else v for v in x] for x in dfE.X], float); yE = dfE.y.astype(int).values
XM = np.array([[np.nan if v is None else v for v in x] for x in dfM.X], float); yM = dfM.y.astype(int).values
print('eICU eligible hours', len(dfE), 'pos', yE.sum(), 'stays', dfE.sid.nunique(), 'hosp', dfE.hosp.nunique())
print('MIMIC eligible hours', len(dfM), 'pos', yM.sum(), 'stays', dfM.sid.nunique())

PARAMS = dict(objective='binary', learning_rate=0.03, num_leaves=3, min_data_in_leaf=40, feature_fraction=0.8,
              bagging_fraction=0.8, bagging_freq=1, lambda_l2=2.0, verbose=-1, seed=7, num_threads=2)
NROUND = 500  # config chosen by select_config.py using eICU grouped CV only

gkf = GroupKFold(n_splits=5)
oof = np.zeros(len(dfE)); fold_of_hosp = {}; fold_models = {}
for k, (tr, te) in enumerate(gkf.split(XE, yE, groups=dfE.hosp)):
    m = lgb.train(PARAMS, lgb.Dataset(XE[tr], yE[tr], feature_name=FEATURES), NROUND)
    oof[te] = m.predict(XE[te])
    for hsp in dfE.hosp.iloc[te].unique():
        fold_of_hosp[hsp] = k
    fold_models[f'fold-{k}'] = m
final = lgb.train(PARAMS, lgb.Dataset(XE, yE, feature_name=FEATURES), NROUND)
predM = final.predict(XM) if len(XM) else np.array([])

# ---- rules baseline on the same hours ----
stays_by = {('E', s['sid']): s for s in eicu['stays']}
stays_by.update({('M', s['sid']): s for s in miiv['stays']})
def rule_scores(df, src):
    alert, score = [], []
    for sid, h in zip(df.sid, df.h):
        fired, pr, sc = evaluate(stays_by[(src, sid)], h)
        alert.append(1 if pr in ('HIGH', 'MODERATE') else 0); score.append(sc + {'HIGH': 100, 'MODERATE': 50, 'LOW': 0}[pr])
    return np.array(alert), np.array(score, float)
rAlertE, rScoreE = rule_scores(dfE, 'E')
rAlertM, rScoreM = rule_scores(dfM, 'M') if len(dfM) else (np.array([]), np.array([]))


# ---- simple baselines (same grouped CV; same external test) ----
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler
def lr_model():
    return make_pipeline(SimpleImputer(strategy='median', add_indicator=True), StandardScaler(), LogisticRegression(max_iter=2000, C=0.5))
oof_lr = np.zeros(len(dfE))
for tr, te in gkf.split(XE, yE, groups=dfE.hosp):
    oof_lr[te] = lr_model().fit(XE[tr], yE[tr]).predict_proba(XE[te])[:, 1]
pred_lrM = lr_model().fit(XE, yE).predict_proba(XM)[:, 1] if len(XM) else np.array([])
nee_i = FEATURES.index('nee')


def boot_ci(y, p, groups, fn, B=1000):
    ug = np.unique(groups); idx = {g: np.where(groups == g)[0] for g in ug}; vals = []
    for _ in range(B):
        samp = RNG.choice(ug, len(ug), replace=True)
        ii = np.concatenate([idx[g] for g in samp])
        if len(np.unique(y[ii])) < 2:
            continue
        vals.append(fn(y[ii], p[ii]))
    if len(vals) < 100:
        return None
    return [round(float(np.percentile(vals, 2.5)), 3), round(float(np.percentile(vals, 97.5)), 3)]


def thin(xs, ys, k=60):
    idx = np.unique(np.linspace(0, len(xs) - 1, min(k, len(xs))).astype(int))
    return [(round(float(xs[i]), 4), round(float(ys[i]), 4)) for i in idx]


def new_alerts_per_day(p_bin, sids, hours):
    total_new = 0; total_hours = len(p_bin)
    for sid in np.unique(sids):
        ii = np.where(sids == sid)[0]; ii = ii[np.argsort(hours[ii])]
        prev = 0; prev_h = None
        for i in ii:
            if p_bin[i] == 1 and (prev == 0 or (prev_h is not None and hours[i] - prev_h > 1)):
                total_new += 1
            prev, prev_h = p_bin[i], hours[i]
    return round(total_new / (total_hours / 24.0), 2) if total_hours else None


def block(y, p, groups, sids, hours, hosp, thr=None, binary=None):
    out = dict(nPatients=int(len(np.unique(sids))), nHospitals=int(len(np.unique(hosp))), nHours=int(len(y)), nPositive=int(y.sum()),
               prevalence=round(float(y.mean()), 4) if len(y) else None)
    ok = len(y) > 0 and len(np.unique(y)) == 2 and y.sum() >= 5
    if ok:
        out['auroc'] = round(float(roc_auc_score(y, p)), 3); out['aurocCI'] = boot_ci(y, p, groups, roc_auc_score)
        out['auprc'] = round(float(average_precision_score(y, p)), 3); out['auprcCI'] = boot_ci(y, p, groups, average_precision_score)
        fpr, tpr, _ = roc_curve(y, p); out['roc'] = [dict(fpr=a, tpr=b) for a, b in thin(fpr, tpr)]
        pr_, rc_, _ = precision_recall_curve(y, p); out['pr'] = [dict(recall=b, precision=a) for b, a in thin(rc_[::-1], pr_[::-1])][::-1]
    else:
        out.update(auroc=None, aurocCI=None, auprc=None, auprcCI=None, roc=[], pr=[])
    if binary is None and p.min() >= 0 and p.max() <= 1 and len(y):
        out['brier'] = round(float(brier_score_loss(y, p)), 4)
        bins = np.quantile(p, np.linspace(0, 1, 11)); cal = []
        for i in range(10):
            mk = (p >= bins[i]) & (p <= bins[i + 1]) if i == 9 else (p >= bins[i]) & (p < bins[i + 1])
            if mk.sum() >= 5:
                cal.append(dict(pred=round(float(p[mk].mean()), 3), obs=round(float(y[mk].mean()), 3), n=int(mk.sum())))
        out['calibration'] = cal
    else:
        out['brier'] = None; out['calibration'] = []
    b = binary if binary is not None else ((p >= thr).astype(int) if thr is not None else None)
    if b is not None and len(y):
        tp = int(((b == 1) & (y == 1)).sum()); fp = int(((b == 1) & (y == 0)).sum()); fn = int(((b == 0) & (y == 1)).sum()); tn = int(((b == 0) & (y == 0)).sum())
        sd = lambda a, c: round(a / c, 3) if c else None
        out['atThreshold'] = dict(threshold=(round(float(thr), 4) if thr is not None else None), sensitivity=sd(tp, tp + fn), specificity=sd(tn, tn + fp),
                                  ppv=sd(tp, tp + fp), npv=sd(tn, tn + fn), alertsPerPatientDay=new_alerts_per_day(b, sids, hours))
    else:
        out['atThreshold'] = None
    return out


# operating threshold: chosen on eICU out-of-fold predictions so that the model fires on the same share of hours as the rules
# baseline (fair, equal-alert-burden comparison); also report it for the external set unchanged.
rule_rate = rAlertE.mean()
thr = float(np.quantile(oof, 1 - rule_rate))
gE = dfE.sid.values
internal = block(yE, oof, gE, dfE.sid.values, dfE.h.values, dfE.hosp.values, thr=thr)
rules_b = block(yE, rScoreE, gE, dfE.sid.values, dfE.h.values, dfE.hosp.values, binary=rAlertE)
external = block(yM, predM, dfM.sid.values, dfM.sid.values, dfM.h.values, np.zeros(len(dfM)), thr=thr) if len(dfM) else None
external_rules = block(yM, rScoreM, dfM.sid.values, dfM.sid.values, dfM.h.values, np.zeros(len(dfM)), binary=rAlertM) if len(dfM) else None

# SHAP (TreeSHAP via LightGBM pred_contrib) — global importance from out-of-fold contributions
contrib_oof = np.zeros((len(dfE), len(FEATURES)))
for k, (tr, te) in enumerate(gkf.split(XE, yE, groups=dfE.hosp)):
    contrib_oof[te] = fold_models[f'fold-{k}'].predict(XE[te], pred_contrib=True)[:, :-1]
imp = sorted([dict(f=f, meanAbsShap=round(float(np.abs(contrib_oof[:, i]).mean()), 4)) for i, f in enumerate(FEATURES)], key=lambda d: -d['meanAbsShap'])

TARGET = (f'Vasopressor escalation within the next {HORIZON} hours: norepinephrine-equivalent dose rises by >=50% and by >=0.05 mcg/kg/min, '
          'or a new vasopressor agent is started. Evaluated every hour while vasopressors are running. Hours followed by ICU death without '
          'escalation (often withdrawal of support) are excluded.')
n_est = sum(1 for s_ in eicu['stays'] if s_['neeEstimated'])
notes = [
    f'Trained and cross-validated on the open eICU-CRD Demo ({len(eicu["stays"])} vasopressor-dependent ICU stays from {len({s_["hospitalid"] for s_ in eicu["stays"]})} US hospitals, 2014–2015). Each eICU patient is scored by a model that never saw their hospital (5-fold cross-validation grouped by hospital).',
    f'External test: MIMIC-IV Demo ({len(miiv["stays"])} vasopressor-dependent stays, one Boston hospital, different EHR). Not used for training or threshold setting. The model configuration was finally chosen by internal cross-validation only, but external results for a few candidate configurations were viewed during early exploration, so the external estimate is not perfectly untouched.',
    'Small open demo datasets: confidence intervals are wide. These results show the approach works end to end on real data; they are not evidence of clinical accuracy.',
    'A logistic regression on the same features performs about as well as the gradient-boosted model (better externally), and current dose alone is close to chance: the value of the platform is the leak-free real-time pipeline, the combination of signals, the explanations and the workflow, not a uniquely powerful model.',
    'External performance is clearly lower and calibration does not transfer (predicted risks are too high at the external site): local recalibration and validation would be required before any use.',
    f'About half of the eICU stays ({n_est}) have some doses charted in mL/h or with an empty unit and were converted with standard premix concentrations (flagged per patient); performance is reported separately for documented-dose stays.',
    'The outcome partly reflects clinicians\' treatment decisions (escalation), not only physiology.',
    'Retrospective, US data, not clinically validated, not a medical device. The model does not recommend treatment.',
    f'Operating threshold ({thr:.3f}) was set on eICU out-of-fold predictions so that the model alerts on the same share of hours as the rule baseline (equal alert burden).',
]
notesAr = [
    f'دُرّب النموذج وقُيّم بالتحقق المتقاطع على قاعدة eICU-CRD Demo المفتوحة ({len(eicu["stays"])} إقامة عناية مركزة على الرافعات من {len({s_["hospitalid"] for s_ in eicu["stays"]})} مستشفى أمريكي، 2014–2015). كل مريض في eICU يُقيَّم بنموذج لم يرَ مستشفاه (تحقق متقاطع خماسي مجمّع حسب المستشفى).',
    f'اختبار خارجي: MIMIC-IV Demo ({len(miiv["stays"])} إقامة على الرافعات، مستشفى واحد في بوسطن، نظام سجلات مختلف)، لم يُستخدم في التدريب ولا في تحديد العتبة. اختيرت إعدادات النموذج نهائياً بالتحقق الداخلي فقط، لكن نتائج خارجية لبعض الإعدادات اطُّلع عليها في الاستكشاف المبكر، فالتقدير الخارجي ليس نقياً تماماً.',
    'البيانات المفتوحة صغيرة، فمجالات الثقة واسعة. النتائج تُثبت أن المنهج يعمل من البداية للنهاية على بيانات حقيقية، وليست دليلاً على دقة سريرية.',
    'الانحدار اللوجستي بنفس الميزات يؤدي تقريباً مثل النموذج (وأفضل قليلاً خارجياً)، والجرعة الحالية وحدها قريبة من الصدفة: قيمة المنصة في خط البيانات اللحظي الخالي من التسرّب، والجمع بين الإشارات، والشرح، وسير العمل، لا في نموذج فريد القوة.',
    'الأداء الخارجي أضعف بوضوح، والمعايرة لا تنتقل (الخطر المتوقع أعلى من الفعلي في الموقع الخارجي): يلزم إعادة معايرة وتحقق محلي قبل أي استخدام.',
    f'حوالي نصف مرضى eICU ({n_est}) وُثّقت بعض جرعاتهم بالمل/ساعة أو بلا وحدة، فحُوّلت بتركيزات الأكياس القياسية (موسوم لكل مريض)، ونعرض الأداء منفصلاً للمرضى ذوي الجرعات الموثّقة.',
    'النتيجة المتنبأ بها تعكس جزئياً قرارات الأطباء العلاجية (التصعيد)، لا الفسيولوجيا وحدها.',
    'بيانات أمريكية بأثر رجعي، غير معتمدة سريرياً، وليست جهازاً طبياً. النموذج لا يوصي بعلاج.',
    f'حُدّدت عتبة التشغيل ({thr:.3f}) على تنبؤات eICU خارج العيّنة بحيث ينبّه النموذج على نفس نسبة الساعات التي تنبّه عليها القواعد (نفس عبء التنبيهات).',
]
est_ids = {s['sid'] for s in eicu['stays'] if s['neeEstimated']}
mk_est = dfE.sid.isin(est_ids).values
def auc_ci(y, p, g):
    return dict(auroc=round(float(roc_auc_score(y, p)), 3), aurocCI=boot_ci(y, p, g, roc_auc_score), nHours=int(len(y)), nPatients=int(len(np.unique(g))))
baselines = [
    dict(name='LightGBM (PerfusionGuard model)', nameAr='نموذج PerfusionGuard (LightGBM)', internal=auc_ci(yE, oof, gE), external=auc_ci(yM, predM, dfM.sid.values)),
    dict(name='Logistic regression, same features', nameAr='انحدار لوجستي بنفس الميزات', internal=auc_ci(yE, oof_lr, gE), external=auc_ci(yM, pred_lrM, dfM.sid.values)),
    dict(name='Current vasopressor dose (NEE) alone', nameAr='جرعة الرافعات الحالية (NEE) وحدها', internal=auc_ci(yE, XE[:, nee_i], gE), external=auc_ci(yM, XM[:, nee_i], dfM.sid.values)),
    dict(name='Transparent rules (severity score)', nameAr='القواعد الشفافة (مجموع الشدة)', internal=auc_ci(yE, rScoreE, gE), external=auc_ci(yM, rScoreM, dfM.sid.values)),
]
subgroups = [
    dict(name='eICU stays with documented doses only', nameAr='مرضى eICU بجرعات موثّقة فقط', **auc_ci(yE[~mk_est], oof[~mk_est], gE[~mk_est])),
    dict(name='eICU stays with some estimated doses', nameAr='مرضى eICU ببعض الجرعات المقدّرة', **auc_ci(yE[mk_est], oof[mk_est], gE[mk_est])),
]
metrics = dict(baselines=baselines, subgroups=subgroups, alertsDefinition='New alert onsets (hour crosses the threshold after an hour below it) per 24 vasopressor-hours', target=TARGET, horizonHours=HORIZON, internal=internal, external=external, rulesBaseline=rules_b,
               rulesExternal=external_rules, featureImportance=imp, notes=notes, notesAr=notesAr)
json.dump(metrics, open(f'{OUT}/metrics.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


# ---- model.json ----
def dump(m):
    d = m.dump_model()
    return [t['tree_structure'] for t in d['tree_info']]
def clean_tree(node):
    # *_count = number of (bagged) training rows reaching the node. LightGBM's TreeSHAP (pred_contrib) and its expected
    # value weight the branches by exactly these counts, so the browser can reproduce SHAP for newly entered patients.
    if 'leaf_value' in node:
        out = {'leaf_value': round(node['leaf_value'], 8)}
        if 'leaf_count' in node:
            out['leaf_count'] = int(node['leaf_count'])
        return out
    return {'split_feature': node['split_feature'], 'threshold': float(node['threshold']), 'decision_type': node['decision_type'],
            'default_left': node['default_left'], 'missing_type': node['missing_type'], 'internal_count': int(node['internal_count']),
            'left_child': clean_tree(node['left_child']), 'right_child': clean_tree(node['right_child'])}
model_json = dict(featureNames=FEATURES, featureLabels={k: dict(en=v[0], ar=v[1], unit=v[2]) for k, v in LABELS.items()},
                  objective='binary', baseScore=0.0, trees=[clean_tree(t) for t in dump(final)],
                  foldModels={k: dict(baseScore=0.0, trees=[clean_tree(t) for t in dump(m)]) for k, m in fold_models.items()},
                  threshold=dict(value=round(thr, 4), label='Equal alert burden to the rule baseline'), horizonHours=HORIZON, target=TARGET)
json.dump(model_json, open(f'{OUT}/model.json', 'w'), separators=(',', ':'))
# Native LightGBM model files (not part of the platform data): used only by test-fixture generators, e.g.
# web/tests/fixtures/gen_shap_fixture.py (full-precision pred_contrib for the browser TreeSHAP parity test).
os.makedirs(f'{W}/models', exist_ok=True)
final.save_model(f'{W}/models/final.txt')
for k_, m_ in fold_models.items():
    m_.save_model(f'{W}/models/{k_}.txt')


# ---- patient files ----
def r2(x, d=3):
    return None if x is None else round(float(x), d)

import shutil
shutil.rmtree(OUT + '/patients', ignore_errors=True)  # never leave stale patient files from earlier runs
os.makedirs(OUT + '/patients', exist_ok=True)
summaries = []; ward = []
for src, pk in (('E', eicu), ('M', miiv)):
    for st in pk['stays']:
        n = st['hours']
        pid = f"{src}-{st['sid']}"
        mid = 'final' if src == 'M' else f"fold-{fold_of_hosp.get(st['hospitalid'], 0)}"
        mdl = final if mid == 'final' else fold_models[mid]
        feats = [[r2(v, 4) for v in features(st, h)] for h in range(n)]  # rounded exactly as written to JSON; scores computed on these
        elig = [st['series']['nee'][h] > 0 and h >= 1 for h in range(n)]
        X = np.array([[np.nan if v is None else v for v in x] for x in feats], float)
        p = mdl.predict(X); cb = mdl.predict(X, pred_contrib=True)
        risk = [r2(p[h], 4) if elig[h] else None for h in range(n)]
        contrib = []
        for h in range(n):
            if not elig[h]:
                contrib.append(None); continue
            order = np.argsort(-np.abs(cb[h, :-1]))[:6]
            contrib.append([dict(f=FEATURES[i], x=r2(feats[h][i]), c=round(float(cb[h, i]), 4)) for i in order])
        labels_ = [label(st, h) if elig[h] else None for h in range(n)]
        rulesPy = []
        for h in range(n):
            fired, pr, _ = evaluate(st, h)
            rulesPy.append(fired + [f'P:{pr}'])
        if src == 'E' and st['hospitalid'] not in fold_of_hosp:
            pass  # stays without eligible labelled hours: scored by fold-0 model (still unseen hospital? not guaranteed) -> mark
        summ = dict(id=pid, source=st['source'], split='external' if src == 'M' else 'train-cv',
                    hospital=('MIMIC-IV (Beth Israel Deaconess, Boston)' if src == 'M' else f"eICU hospital {st['hospitalid']}"),
                    age=st['age'], sex=st['sex'], weightKg=st['weightKg'], admissionDx=st['admissionDx'], sepsis=bool(st['sepsis']),
                    neeEstimated=bool(st['neeEstimated']), hours=n, vasoStartHour=st['vasoStartHour'], outcome=st['outcome'],
                    peakNee=r2(max(st['series']['nee']), 3), maxRisk=r2(max([x for x in risk if x is not None], default=None), 4))
        detail = dict(summ, series=st['series'], labs=st['labs'], crt=st['crt'],
                      model=dict(modelId=mid, risk=risk, features=feats, contrib=contrib, label=labels_),
                      rulesPy=rulesPy)
        json.dump(detail, open(f"{OUT}/patients/{pid}.json", 'w'), separators=(',', ':'), default=lambda o: float(o))
        summaries.append(summ)
        lacs = st['labs']['lactate']
        ward.append(dict(id=pid, map=st['series']['map'], nee=st['series']['nee'], uo=st['series']['uo'], risk=risk,
                         pr=[r[-1][2:] for r in rulesPy], score=[sum({'MAP_LOW':3,'NEE_RISING':2,'AGENT_ADDED':2,'UO_LOW':1,'LACTATE_RISING':2,'LACTATE_NOT_CLEARING':1,'CRT_DELAYED':2,'FLUID_ACCUM':1}.get(x,0) for x in r) for r in rulesPy],
                         lactate=lacs))

cohort = dict(meta=dict(
    generated=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
    sources=[dict(name='eICU-CRD Demo 2.0.1', url='https://physionet.org/content/eicu-crd-demo/2.0.1/', license='Open Data Commons Open Database License v1.0',
                  stays=len(eicu['stays']), hospitals=len({s['hospitalid'] for s in eicu['stays']})),
             dict(name='MIMIC-IV Demo 2.2', url='https://physionet.org/content/mimic-iv-demo/2.2/', license='Open Data Commons Open Database License v1.0',
                  stays=len(miiv['stays']), hospitals=1)],
    cohortDefinition=('Adult ICU stays that received a continuous vasopressor infusion (norepinephrine, epinephrine, phenylephrine, dopamine or '
                      'vasopressin) in the open eICU-CRD Demo and MIMIC-IV Demo databases; series shown hourly from ICU admission for up to 120 h. '
                      'Sepsis flag = sepsis or septic shock in the diagnosis list or admission diagnosis.'),
    nPatients=len(summaries), nSepsis=sum(s['sepsis'] for s in summaries)), patients=summaries)
json.dump(cohort, open(f'{OUT}/cohort.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
json.dump(dict(patients=ward), open(f'{OUT}/ward.json', 'w'), separators=(',', ':'), default=lambda o: float(o))

print('threshold', round(thr, 4), 'rule alert rate', round(rule_rate, 3))
for nm, b in [('internal', internal), ('rules', rules_b), ('external', external), ('external_rules', external_rules)]:
    if b: print(nm, {k: b[k] for k in ('nPatients', 'nHours', 'nPositive', 'prevalence', 'auroc', 'aurocCI', 'auprc', 'auprcCI', 'brier', 'atThreshold')})
print('top features', imp[:10])
for b_ in baselines: print(b_['name'], b_['internal']['auroc'], b_['internal']['aurocCI'], b_['external']['auroc'], b_['external']['aurocCI'])
for g_ in subgroups: print(g_['name'], g_['auroc'], g_['aurocCI'], g_['nPatients'])
