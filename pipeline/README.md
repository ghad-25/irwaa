# PerfusionGuard AI — data & model pipeline

Everything shown in the platform is computed by these scripts from two open, de-identified PhysioNet datasets
(Open Data Commons Open Database License v1.0):

- eICU Collaborative Research Database Demo v2.0.1 — https://physionet.org/content/eicu-crd-demo/2.0.1/ (training + grouped cross-validation)
- MIMIC-IV Clinical Database Demo v2.2 — https://physionet.org/content/mimic-iv-demo/2.2/ (external test, never used for training or tuning)

Run: `bash run_all.sh` (Python 3, pandas, numpy, lightgbm 4.x, scikit-learn, statsmodels, scipy).

## Cohort
ICU stays with a continuous vasopressor infusion (norepinephrine, epinephrine, phenylephrine, dopamine, vasopressin).
eICU: 229 stays, 97 hospitals. MIMIC-IV: 48 stays, 1 hospital. 277 stays in total, 94 with sepsis. Hourly bins from ICU admission, up to 120 h.

## Key definitions
- **NEE** (mcg/kg/min): NE + epinephrine + phenylephrine/10 + dopamine/100 + vasopressin (U/min) × 2.5.
- eICU rows charted in mL/h without concentration use standard premix bags (NE 4 mg/250 mL, epinephrine 4 mg/250 mL,
  dopamine 400 mg/250 mL, phenylephrine 20 mg/250 mL, vasopressin 20 U/100 mL) and are flagged `neeEstimated`. Rows above plausibility caps
  (NE 1.5, epi 1.0, phenylephrine 10, dopamine 25 mcg/kg/min; vasopressin 0.1 U/min) are excluded as unit errors.
- **Urine output** (`uo.py`): rolling rate (6 h; also 3 h) known at the end of each hour from charts already recorded — no future data.
- **Labs**: eICU `labresultoffset`; MIMIC `storetime` (time the result was available) when present.
- **Target**: within the next 6 h, NEE rises ≥50% and ≥0.05 mcg/kg/min, or a new vasopressor is added. Evaluated hourly while on vasopressors. Hours followed by ICU death without escalation (often withdrawal of support) are excluded.
- **Rules**: `rules.py` = reference implementation of `../contract/RULES.md` (identical TypeScript version in the web app, parity-tested hour by hour).

## Model & evaluation
LightGBM (3 leaves, 500 rounds, lr 0.03, min_data_in_leaf 40, L2 2.0), configuration chosen by `select_config.py` using eICU grouped CV only (MIMIC never loaded). 5-fold cross-validation **grouped by hospital** on eICU; each eICU patient is
displayed with the out-of-fold model that never saw their hospital. Final model (all eICU) scores MIMIC. 95% CIs by bootstrap over patients.
Operating threshold = equal alert burden to the rule baseline (chosen on eICU out-of-fold predictions only).
SHAP contributions = LightGBM TreeSHAP (`pred_contrib`). Model trees are exported to `model.json` and executed in the browser.
`model.json` tree nodes keep `internal_count` (split nodes) and `leaf_count` (leaves): the number of bagged training rows reaching the
node, which LightGBM's TreeSHAP and expected value use as branch weights. The web app uses them to compute exact SHAP for manually
entered patients (parity-tested against `pred_contrib`). `build.py` also saves the native models to `work/models/*.txt` (used only by
`web/tests/fixtures/gen_shap_fixture.py`).

## Limitations
Small open demo datasets (wide CIs); US data 2008–2019; retrospective; the target partly reflects clinician decisions; dose estimation for
some eICU stays; not clinically validated; not a medical device; no treatment recommendations.
