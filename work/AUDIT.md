# PerfusionGuard pipeline: independent audit

Scope: the CURRENT pipeline (`pipeline/*.py` as of 21:30, with the uo.py urine fix and MIMIC lab storetime) and the regenerated outputs in `out/data` (21:31–21:32). Snapshots I audited: `work/audit/snap_v2/` (code) and `work/audit/out_v2/` (outputs). Scratch scripts: `work/audit/a*.py`.

Severity: CRITICAL = fix before showing. IMPORTANT = fix it or disclose it. MINOR = polish.

---

## What checks out

- **Grouped CV is truly grouped.** No hospital appears in both train and test of any fold. Each of the 233 eICU patients' `modelId` is the fold model that excluded their hospital (0 mismatches). Rebuilding the CV from the JSON feature vectors gives OOF AUROC 0.705 (reported 0.702). (`a2_cv.py`)
- **Headline numbers can be recomputed from the patient JSONs.** Internal: 6539 h, 890 positive, 231 patients, AUROC 0.704, AUPRC 0.334. External: 1938 h, 203 positive, 50 patients, AUROC 0.596, AUPRC 0.165. metrics.json says 0.702/0.331 and 0.595/0.162. The small gap is explained under MINOR-1. (`a1_metrics.py`)
- **In-browser inference works.** Walking the model.json trees (NaN goes to default_left; missing_type "None" treats NaN as 0) on the JSON features reproduces the stored risk to within 5e-5. (`a3_infer.py`)
- **No MIMIC data in training or in the threshold.** The final model is trained on eICU only and the threshold comes from eICU OOF. The one exception, config selection, is CRITICAL-1.
- **Features are causal after the urine fix.** Every feature uses data with t < end of hour h. The label window is (h, h+6], so it does not overlap the features. `uo_known` skips charts with t ≥ end of hour. The fix moved AUROC from 0.704 to 0.702, so urine leakage was not what drove performance (a good answer if a judge asks).
- **NEE formula** NE + epi + phenylephrine/10 + dopamine/100 + vasopressin U/min × 2.5 is implemented correctly in both extractors.
- **MIMIC dose units are correct.** In the demo, NE/epi/phenylephrine/dopamine are all rateuom mcg/kg/min and vasopressin is units/hour (divided by 60).
- **Doses checked by hand against raw infusiondrug rows:**
  - 837709, NE in mL/h: 66 × 16 mcg/mL / 60 / 67.6 kg = 0.2604 at h1 ✓; 47 → 0.1854 at h2 ✓.
  - 1598701, NE in mcg/min, 51 kg: 4 → 0.0784 at h22 ✓; 5 → 0.098 ✓; charted 0 at offset 3970 → 0 at h66 ✓; 0.5 → 0.0098 at h67 ✓.
  - 2432352, vasopressin in mL/h: 15 × 0.2 / 60 = 0.05 U/min ✓. Its 73.75, 90 and 150 mL/h rows are dropped by the cap.
  - 2705166 (NE "()") and 2778278 (vasopressin "()"): arithmetic ✓, but the unit is likely wrong (see IMP-1).
- **MAP is correct.** Hourly medians match raw vitalPeriodic/vitalAperiodic for 837709 (h1, h2, h5) and 2705166 (h5, h8, h9). eICU MAP coverage is 96% of hours.
- **Rules parity holds.** rules.py matches RULES.md (v2, UO_LOW = uo[h] < 0.5). Re-running evaluate() on the patient-JSON series reproduces `rulesPy` in 20,462 of 20,462 hours.
- **The SSC 2026 reference is real.** The 2026 Surviving Sepsis Campaign guideline suggests an initial MAP of 60–65 mmHg for patients ≥65. I checked this only through a secondary summary (epocrates), not the guideline itself.

---

## CRITICAL

**C1. The note "MIMIC ... never used for training or tuning" is not true as written.**
`pipeline/exp.py` compares 8 configurations (feature set × num_leaves × rounds) and prints MIMIC AUROC/AUPRC for each.

| Config | eICU AUROC | MIMIC AUROC |
|---|---|---|
| 3 leaves / 300 rounds | 0.711 (best internal) | 0.576 |
| 7 leaves / 200 rounds (chosen) | 0.702 | 0.595 (best on MIMIC) |

The chosen configuration is the best on MIMIC but not on eICU. The effect is small (≤0.02 AUROC, well inside the CI), but the claim is false and the code that disproves it ships with the pipeline.
Fix: pick the config on internal CV only (or declare 7/200 pre-specified), delete or rename exp.py's MIMIC columns, and change the note to "not used for training; configuration fixed before external evaluation" only if that becomes true. Otherwise say "a small number of configurations were compared on MIMIC; differences ≤0.02".

**C2. "Pressure cost" (lowest MAP/NEE) is essentially peak vasopressor dose. Do not present it as a new marker that works independently of MAP.**
- Spearman correlation between log(min MAP/NEE) and log(max NEE) in the first 24 h: −0.988.
- AUC for death: pressure cost 0.704, peak NEE alone 0.687.
- The "adjusted for MAP" p-value (1.2e-4) only shows that dose predicts death once MAP is held fixed. log(MAP/NEE) = log MAP − log NEE, so after adjusting for MAP the NEE part is all that is left.
- With peak NEE and median MAP both in the model, the pressure-cost term gives p = 0.33. Peak NEE + MAP alone: NEE p = 0.0002.
- The tertiles are dose tertiles: median peak NEE is 0.60 / 0.17 / 0.05 for the low / mid / high tertiles.
- The ratio is unstable at tiny doses (range up to 13,793; 5 patients above 5000).
- 46% of the low-tertile patients have estimated doses.

Fix: describe it as "higher vasopressor requirement for a given MAP is associated with ICU mortality (known; dose-mortality)". Drop or relabel `pAdjustedForMap`, or add peak NEE to the model and report that result. (`a7_evidence.py`)

---

## IMPORTANT

**I1. Unit inference for empty-unit eICU rows is probably wrong, and phenylephrine "Volume (ml)" rows are read as rates.**
- `unit_of()` returns '' both for names ending in "()" and for names with no parentheses at all ("Norepinephrine", "Vasopressin", "Volume (ml) Phenylephrine ()").
- NE "()" (456 rows, 21 stays, hospitals 381–404) is assumed to be mcg/min. Those stays then show median running dose 0.173 and median peak 0.40 mcg/kg/min, against 0.079 / 0.164 for stays with a documented mcg/min unit. That is about 2× too high, which fits these rows actually being mL/h.
- Vasopressin "()" is read as U/h. That gives a median of 0.05 and a peak of 0.076 U/min, where documented vasopressin sits at 0.04 everywhere. Its 90th-percentile raw value is 22.8, which would be 0.38 U/min, so these rows are also most likely mL/h.
- Dopamine "()" is assumed to be mcg/kg/min. The raw median is 16 and the 90th percentile is 44, above the cap of 25, which again points to mL/h.
- "Volume (ml) Phenylephrine ()" is a volume column (values 6.75–197). It is read as phenylephrine mcg/min in 6 stays. In 4 of them (2770318, 2739712, 2841584, 2757707) it is the only vasopressor, so those patients are in the cohort only because of these rows: 77 "vasopressor" hours.

Fix: exclude "Volume (ml)" names. Treat "()" rows as mL/h with the standard concentration, or drop them. At minimum, list them in the notes.

**I2. Most of the eICU training data uses estimated doses, and the notes understate this.**
- log: 3,569 of 7,034 used rows are estimated. 132 of 233 stays (57% of labelled hours) have `neeEstimated`.
- None of the NE mL/h rows carry drugamount/volume. 2,053 of them (31 hospitals) are converted at 4 mg/250 mL.
- types.ts says "the dataset's modal bag concentration". That is wrong: among documented NE rows the modal bag is 16 mg/250 mL (715 rows), then 8 mg (656), then 4 mg (369). The 4 mg assumption is defensible (its dose distribution is plausible), but it is not the modal bag.
- OOF AUROC is 0.743 on non-estimated stays and 0.681 on estimated stays.

Fix: correct the types.ts comment and say "about half of eICU dose rows were estimated" in the notes.

**I3. Carry-forward expiry after 7 h creates false stops and restarts.**
- 292 times an agent goes more than 7 h without a new chart after a nonzero rate. In 269 of those (92%) the next chart is again >0, often at the same rate. Examples: 249328 NE 1.0 and vasopressin 0.04 both resume unchanged after an 8 h gap; 2705166 NE 3.8 resumes after a 27 h gap. These are charting gaps, not stops.
- 159 agent-stays are "silently stopped" while the ICU stay continues.
- Effects: these hours drop out of eligibility, `hours_on_vaso` is undercounted, and labels fire on a re-appearing agent. Up to 51 of the 890 positive labels (34 "agent added" + 17 "NEE rise", ≤6%) come from an agent that had been on earlier; the 965562 dopamine case is an example.

Fix: lengthen the carry-forward for interface-charted hospitals, or require a charted 0 (or a gap of more than X h followed by a different rate) before calling a restart an escalation. At minimum, disclose it.

**I4. Death is inside the "escalation" label, including deaths after withdrawal of care.**
- 148 of 890 eICU positives (17%) are death-only. In 50 of those, NEE is lower at the end of the window than at hour h, which looks like weaning or comfort care, yet the hour is labelled escalation.
- The death window is actually ≤ h+7 (`dischargeHour <= end + 1`).
- Escalation-only label: prevalence 11.3%; the current model gets AUROC 0.663, and retraining on that label gets 0.68.

Fix: report escalation-only performance next to the composite, or exclude deaths after de-escalation.

**I5. External results are weak. Present them that way.**
- MIMIC AUROC 0.595 (0.519–0.670).
- The external model-vs-rules AUROC difference has a 95% CI of −0.04 to +0.11 (patient bootstrap), so it is not significant. Internally the difference is significant: +0.05 to +0.14 (hospital bootstrap).
- Calibration is poor: the top decile predicts 0.505 and observes 0.206, and the 0.22–0.30 deciles observe about 0.10–0.12.
- At the eICU threshold the model alerts on about 48% of MIMIC vasopressor hours (the rules alert on about 37%), and only 23–25% of eICU hours were set to alert. The "equal alert burden" does not carry over.

Honest line: "Discrimination dropped from 0.70 to 0.60 in a different hospital/EHR; it would need local recalibration."

**I6. The rules baseline is weak, and a simple model nearly matches LightGBM.**
- Single features on the same eICU hours: current NEE 0.627, hour since admission 0.622, last bicarbonate 0.632. The full rules baseline scores 0.609, so the "beats rules" comparison is against a baseline that one raw variable beats.
- A 4-variable logistic regression (NEE, 6-h mean MAP, HR, bicarbonate) under the same grouped CV gets 0.694, against 0.702 for LightGBM (on MIMIC: 0.534 against 0.595).

Fix: show at least one simple-model baseline. Frame the rules as an explainability layer, not the competitor. (`a6_ablate.py`)

**I7. The DISCORDANT evidence is internal only and does not replicate.**
- eICU RR 1.70 (1.09–2.51), from 399 hours in 88 patients. MIMIC RR 1.04 (0.41–1.88).
- In eICU the effect comes from the perfusion-signal part. A rising pressor alone with MAP ≥65 gives RR 1.11. Within rising-pressor hours, a perfusion signal vs none gives 0.163 vs 0.090.
- If DISCORDANT or its thresholds were adjusted after looking at eICU (RULES.md says it "fixes the old upper-bound bug"), the eICU RR is in-sample.

Fix: say "observed in eICU, not replicated in the 50-patient MIMIC demo".

**I8. MIMIC doses have no plausibility caps, and the hourly-dose rule picks up short spikes.**
- NE rows of 7.56, 7.26, 3.19 and 2.41 mcg/kg/min lasting 10–28 min (stays 30955999, 33281088, 30932571, 34100191) look like flushes or bag changes. Phenylephrine reaches 10.16.
- The rule takes the latest-starting interval that overlaps the hour, so a 10-minute spike, or an interval that ended mid-hour, sets the hour's dose. MIMIC peak NEE reaches 3.19–3.23 in 2 stays.
- eICU applies caps; MIMIC does not. Spikes like these create escalation labels in the external set.

Fix: apply the same LIMITS, and use the rate active at the end of the hour (endtime ≥ tend).

---

## MINOR

1. **metrics.json and the patient files are not computed from the same predictions.** metrics.json uses OOF predictions on unrounded features; the patient files use 4-dp rounded features. Recomputing from the JSONs gives AUROC 0.704 vs 0.702 and specificity 0.736 vs 0.743. 2 hours flip alert status at the threshold because of 4-dp risk rounding. Compute metrics from the same rounded predictions.
2. **eICU labs use labresultoffset (specimen time).** Median result delay (from labresultrevisedoffset) is 26 min for lactate and 42 min for bicarbonate (90th percentile 71–101). Shifting all eICU labs +60 min changes AUROC from 0.702 to 0.705, so there is no material leakage. Note it anyway; MIMIC now uses storetime, so the two sources are asymmetric.
3. **CIs bootstrap by stay, but CV is grouped by hospital.** The hospital-level CI is [0.657, 0.748], so this does not matter. Also: 1 eICU uniquepid has stays in 2 hospitals (cross-fold patient overlap, negligible), 12 eICU and 6 MIMIC subjects have more than one stay, and "bootstrap by patient" really means by stay.
4. **`alertsPerPatientDay` needs its definition stated.** It is alert onsets per 24 labelled vasopressor-hours, not per ICU patient-day, and gaps in eligible hours start new episodes. At an equal share of alert hours the model gives 1.48 and the rules 2.46, because model alerts are longer episodes.
5. **eICU urine double-counting.** 17 eICU offsets have 2 urine labels with the same volume (e.g. 640796 "Urine" + "Indwelling Catheter Output", 273 mL each), and the values are summed. Nephrostomy output is excluded.
6. **Fluid balance.** eICU fluid balance includes "24 HR TOTAL OUTPUT" rows, which double-count. MIMIC credits each infusion's whole future volume to its start hour (future data in `fluid_cum`, external set only).
7. **Dropped rows carry the previous rate forward.** When a row is dropped by LIMITS or as unconvertible (295 rows), the previous rate carries forward instead of the hour becoming unknown.
8. **Contract drift.**
   - types.ts `uo` comment still says "in that hour (null = not charted)"; it is now a 6-h rolling rate.
   - The `nee` comment says "0 = documented off, null = unknown", but 0 is also used for not-yet-charted hours and expired carry-forward.
   - RULES.md's "not evaluable" state and its NEE tie-break are not in rules.py.
   - The mapLower 60 override for age ≥65 is not used in the evaluated baseline (always 65), so the UI may show different alerts from the ones evaluated.
9. **MIMIC details.** CRT "Abnormal >3 secs" is mapped to ">2s". Age is anchor_age. ICU death is deathtime ≤ outtime + 6 h, which differs from eICU's unitdischargestatus.
10. **Fragile run order.** evidence.py and exp.py `exec` a prefix of build.py and need cwd = pipeline. evidence.py edits metrics.json in place, so re-running build without evidence silently removes the evidence block.
11. **Notes count.** The notes say 233 stays; 231 contribute labelled hours.

---

## Questions a judge or clinician could ask, with one-line answers

- **"Is this just predicting the doctors' behaviour?"** Partly yes; the label is a treatment decision. Escalation-only AUROC is 0.66–0.68 internally.
- **"Does it generalise?"** Barely. 0.60 in MIMIC, poorly calibrated, and not significantly better than the rules there.
- **"Why gradient boosting?"** A 4-variable logistic regression gets 0.694 against 0.702. The value is in the data pipeline and explanations, not model complexity.
- **"Is 'pressure cost' new?"** No. It tracks peak dose (ρ = −0.99), and dose-mortality is well known.
- **"Are the doses real?"** About half of eICU rows use assumed concentrations or units, and some empty-unit rows look like mL/h (I1, I2).
- **"Leakage?"** Hospital-grouped CV is verified. Urine leakage was found and fixed (Δ AUROC −0.002). The lab-timing shift has no effect. Only MIMIC config selection remains (C1).
- **"Why include death?"** Disclose it: 17% of positives are death-only, a third of those during de-escalation.

---

## Re-check of the regenerated outputs (pipeline 21:46–21:49, outputs 21:50); critical issues only

Snapshots: `work/audit/snap_v3/` (code) and `work/audit/out_v3/` (outputs). Scripts re-run: a1, a2, a3, rules parity, a8_pc.py.

**Consistency checks: all pass.**
- **metrics.json matches the patient files.** Recomputing from the JSONs gives internal 7428 h / 938 positive / 223 patients, AUROC 0.658, AUPRC 0.253, sensitivity 0.48, specificity 0.75. External: 1909 / 176 / 48, AUROC 0.586, AUPRC 0.147. These equal the metrics.json values.
- **Grouped CV still holds.** Rebuilding the CV from the JSON features with the new config (3 leaves / 500 rounds) reproduces each patient's risk to within 5e-5. No hospital crosses folds and there are 0 modelId mismatches. The 2 stays from hospital 266 have no labelled rows; that hospital is in no training set, so fold-0 is still a model that never saw it.
- **model.json inference** reproduces the stored risk to within 5e-5 (2 hours flip at the threshold because of 4-dp rounding).
- **Rules parity:** 0 mismatches. **Counts:** cohort.json has 277 patients, the patients folder has 277 files, and metrics.json carries the evidence block (evidence ran after build).
- **No new leakage.**
  - CARRY_H = 12 uses only charts already recorded.
  - Labels and features are unchanged in timing.
  - Excluding death-without-escalation windows is selection on the outcome, but only at evaluation, and the target text says so.
  - The MIMIC rule that drops rows shorter than 15 min decides by endtime, which is future information for a row that starts in the last 15 min of an hour. This affects the external set only. MINOR.
  - select_config.py uses no MIMIC data (it replaces miiv with an empty list).

**Remaining CRITICAL (wording): the pressure-cost definition contradicts its own number.**
The definition says pressure cost "adds information beyond MAP, but not beyond peak dose itself". The new `pAdjustedForPeakDose` is 0.011, which reads as "it does add beyond peak dose". That residual signal is MAP, because log(MAP/NEE) = log MAP − log NEE (Spearman with peak dose −0.988). Adjusting for peak dose and median MAP together gives p = 0.375 for pressure cost; peak dose + MAP alone gives p < 0.001 for dose and p = 0.004 for MAP (`a8_pc.py`).
Fix: report p adjusted for both peak dose and MAP (≈0.37), or rename the field and reword it as "beyond peak dose the remaining signal is MAP itself".

**IMPORTANT (wording, not new bugs).**
- **DISCORDANT is no longer significant even in eICU** under the escalation-only label: RR 1.39 (0.87–2.06). MIMIC is 0.91 (0.27–1.81). No pitch or UI text should say the discordant pattern predicts escalation. metrics.json no longer contains the old "1.7".
- **The note "current dose alone is already informative" no longer holds.** NEE alone scores AUROC 0.567 internally and 0.498 externally, which is chance. Reword.
- **The logistic regression beats LightGBM externally** (0.596 vs 0.586), and internal LightGBM is 0.658 vs 0.635. The note "performs about as well" is fair; keep it.
