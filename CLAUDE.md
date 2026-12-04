# Irwaa (إرواء) — project context for Claude Code

The product name is **Irwaa** (Arabic: **إرواء**), matching the team presentation. It was previously called PerfusionGuard AI; the manual-patient export format id `perfusionguard.manualPatient.v1` and the localStorage key `pg.manualPatients.v1` keep the old name for compatibility.

Talk to the user (Aleen, technical lead) in Arabic. Code, comments and commit messages stay in English.

## What this is
A clinical decision-support prototype for patients on vasopressors (mostly septic shock), built for the Health
Innovation Hackathon (Riyadh). It flags "acceptable blood pressure, worsening perfusion" and suggests re-assessment;
it never recommends treatment. Everything runs on real open data (PhysioNet, ODbL, de-identified):
- eICU-CRD Demo 2.0.1: 229 vasopressor stays, 97 hospitals. Training plus 5-fold CV grouped by hospital.
- MIMIC-IV Demo 2.2: 48 stays. External test only. Never used for training, tuning or threshold choice.

Public site (GitHub Pages, served from `docs/` on main): https://ghad-25.github.io/irwaa/
Repository: https://github.com/ghad-25/irwaa
claude.ai artifact version (has the AI note): https://claude.ai/artifact/8gbLr39uH6m3M7NaZJu5VW
After changing the web app: `npm run build` in `web/`, then replace `docs/` with `web/dist/` (keep `docs/.nojekyll`).

## Layout
- `contract/types.ts`: the JSON data contract between the pipeline and the web app. `contract/RULES.md`: the transparent rules.
- `pipeline/`: Python. `eicu_extract.py` and `miiv_extract.py` (raw → hourly series), `uo.py` (leak-free urine rate),
  `rules.py` (reference rules), `build.py` (features, labels, LightGBM, baselines, metrics, JSON export),
  `evidence.py` (pressure-cost and discordant analyses), `select_config.py` (hyper-parameters chosen on eICU CV only).
- `out/data/`: pipeline output (cohort.json, metrics.json, model.json, ward.json, patients/*.json).
- `web/`: Vite + React + TypeScript. `src/engine/` (rules.ts, gbdt.ts runs the LightGBM trees in the browser, handover.ts,
  features.ts = exact port of build.py `features()`, uo.ts = port of uo.py, nee.ts = NEE from doses, shap.ts = exact path-dependent
  TreeSHAP using node counts, pyround.ts = Python `round()` semantics),
  `src/pages/` (Ward, Patient, ModelPage, CrtPage, Method, ManualEditor), `src/crt/` (CRT from uploaded video),
  `src/manual/` (manual patients: types, store = localStorage `pg.manualPatients.v1`, convert = manual → PatientDetail, validate),
  `src/ai/` (claude.ts = optional `window.claude.use("sample")` wrapper, note.ts = factual input for the AI note draft).
- Routes: `#ward`, `#patient-<slug>` (dataset or manual), `#model`, `#crt`, `#method`, `#new`, `#edit-<slug>`.

## Manual patients (browser only)
- `#new` / `#edit-<id>`: demographics, hourly grid (MAP, HR, SpO2, RR, temp, GCS, 5 vasopressor doses, urine mL, net fluid mL), labs, CRT.
  "Start from a real case" copies the first N hours of a dataset patient exactly (default M-39061571, 8 h); copied hours keep the
  dataset's derived urine rates (`copiedUo`), because raw urine charts are not exported. Urine volume for hour h is charted at minute
  h*60+59; derived rates for entered hours need ≥ half the window charted, so after a copy the 6-h rate is "not recorded" until 3 entered hours.
- Converted in memory to `PatientDetail` (source "Manual entry", split "manual", id `U-…`) and scored with the FINAL model on
  pipeline-eligible hours (NEE > 0, h ≥ 1); rules use the patient's MAP target. Shown in a "Your patients" section on the ward.
- Export/import JSON, in-page delete confirmation, CRT page "Save to patient". Never enter names or identifiers.
- Optional AI clinical-note draft (Patient page) only appears when the claude.ai host provides `sample`; output is plain React text.
- `work/AUDIT.md`: independent audit findings and their fixes. `work/audit/*.py`: audit scripts.
- `DEMO_GUIDE_AR.md`: Arabic demo script and judges' Q&A.

## Commands
- Raw data: unzip the two PhysioNet ZIPs into `data/eicu/eicu-collaborative-research-database-demo-2.0.1/` and
  `data/miiv/mimic-iv-clinical-database-demo-2.2/`.
- Pipeline: `pip install -r requirements.txt`, then from `pipeline/` run `eicu_extract.py`, `miiv_extract.py`, `build.py`
  and `evidence.py` in that order (`bash run_all.sh` does all four). It takes about 1–2 minutes. The output is deterministic.
- Web: `cd web && npm install`, then `npm run sync-data` (copies `out/data` into `public/data`), `npm run dev`, `npm test`
  (102 tests, including hour-by-hour parity of rules, model, features, NEE and TreeSHAP with the pipeline, and of uo.ts with uo.py)
  and `npm run build`. `node scripts/manual-check.mjs <preview-url>` is a Playwright smoke test of manual entry and the AI note.
- Test fixtures: `web/tests/fixtures/gen_uo_fixture.py` (runs the real uo.py) and `gen_shap_fixture.py` (LightGBM pred_contrib from
  `work/models/*.txt`, written by build.py). Re-run both after retraining.

## Invariants (do not break)
- No leakage: every feature at hour h uses only data recorded before the end of hour h. Labs use availability time.
- MIMIC is touched only for external evaluation.
- The rules, the features, NEE, urine rates, the model and SHAP must match exactly between Python and TypeScript (the parity tests enforce this). Risk is computed on features rounded to 4 dp.
- model.json trees carry `internal_count`/`leaf_count` (needed by the browser TreeSHAP); keep them in any export change.
- Never add synthetic or made-up patients or numbers. Every dataset number shown in the UI must come from `out/data`; manual patients
  show only what the user typed and values computed from it, always labelled "Manual entry".
- Report results honestly. Internal AUROC is 0.66 (rules 0.59, logistic regression 0.64). External AUROC is 0.59, and calibration does not transfer.
  Pressure cost is mainly a dose signal. The discordant pattern is not significant.
