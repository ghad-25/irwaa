# Irwaa (إرواء)

**Live platform:** https://ghad-25.github.io/irwaa/

A perfusion-response monitor for ICU patients on vasopressors (mostly septic shock). It flags the pattern
"blood pressure looks acceptable, but perfusion is worsening" and suggests that the patient be re-assessed.
Built for the Health Innovation Hackathon (Riyadh). Formerly "PerfusionGuard AI".

> Research prototype. It is not a medical device, it has not been clinically validated, and it makes no treatment recommendations.

## What it does
- **Tele-ICU ward board:** 277 real ICU stays on vasopressors, ranked by how urgently each needs re-assessment.
- **Patient view:**
  - an hour-by-hour replay of the stay
  - the machine-learning risk of vasopressor escalation within 6 h
  - the transparent rules that fired
  - a SHAP explanation for every alert
  - a deterministic shift-handover summary
- **Add a new patient:** enter hourly vitals, vasopressor doses, urine output, labs and CRT, or start from a real case. Features, rules, model risk and SHAP are all computed in the browser, and the data stays in the browser.
- **CRT from video:** measures capillary refill time from an uploaded fingertip video, and the result can be saved to a patient.
- **Model page:** an honest comparison with the rule baseline, logistic regression and NEE alone, plus external testing, subgroups and limitations.
- **AI clinical-note draft:** appears only when the platform runs inside claude.ai, and is hidden on this static site.
- Arabic and English interface, with right-to-left layout for Arabic.

## Data
The platform uses two open, de-identified PhysioNet datasets, both under the Open Data Commons Open Database License v1.0:
- [eICU-CRD Demo 2.0.1](https://physionet.org/content/eicu-crd-demo/2.0.1/): 229 vasopressor stays from 97 hospitals. Used for training and 5-fold cross-validation grouped by hospital.
- [MIMIC-IV Clinical Database Demo 2.2](https://physionet.org/content/mimic-iv-demo/2.2/): 48 stays. Used only as an external test set.

The derived data in `out/data` and `docs/data` is shared under the same ODbL terms.

## Results
- **Internal (out-of-fold):** AUROC 0.66, against 0.59 for the rules and 0.64 for logistic regression.
- **At equal alert burden:** the model catches 48% of escalations against 42% for the rules, with about half as many new alerts.
- **External (MIMIC):** AUROC 0.59. Calibration does not transfer, so local validation is the next step.

## Layout and how to run
See `CLAUDE.md`. In short:
- **Web app:** `cd web && npm install && npm run sync-data && npm run dev`, and `npm test` for the 102 tests, which include hour-by-hour Python↔TypeScript parity checks.
- **Pipeline:** `pip install -r requirements.txt`, unzip the PhysioNet ZIPs into `data/`, then run `pipeline/run_all.sh`.
- **Site:** `docs/` holds the built site served by GitHub Pages. Rebuild it with `npm run build` in `web/` and copy `web/dist` to `docs/`.

The Arabic demo guide is in `DEMO_GUIDE_AR.md`, and the independent audit is in `work/AUDIT.md`.
