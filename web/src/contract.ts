/**
 * PerfusionGuard AI — data contract between the Python pipeline and the web platform.
 * All files are static JSON served from /data (relative path "./data/...").
 * Time unit everywhere: hours since ICU admission (integer hour bins, bin h = [h, h+1)).
 * Missing value = null (NEVER 0). The UI must render null as "Not recorded".
 */

export type Source = "eICU-CRD Demo 2.0.1" | "MIMIC-IV Demo 2.2" | "Manual entry"; // "Manual entry" = patient typed in by the user (browser only, never exported by the pipeline)

/** data/cohort.json */
export interface Cohort {
  meta: {
    generated: string;            // ISO timestamp
    sources: { name: Source; url: string; license: string; stays: number; hospitals: number }[];
    cohortDefinition: string;     // plain-English cohort definition
    nPatients: number;
    nSepsis: number;
  };
  patients: PatientSummary[];
}

export interface PatientSummary {
  id: string;                     // display id, e.g. "E-1035"  (E = eICU, M = MIMIC)
  source: Source;
  split: "train-cv" | "external" | "manual";  // eICU = cross-validated out-of-fold; MIMIC = external test; manual = entered in the browser
  hospital: string;               // pseudonymous, e.g. "eICU hospital 73"
  age: number | null;             // years (eICU caps at ">89" -> 90)
  sex: "M" | "F" | null;
  weightKg: number | null;
  admissionDx: string;            // free text admission diagnosis
  sepsis: boolean;                // sepsis/septic shock documented
  neeEstimated: boolean;          // some doses charted in mL/h without concentration or with an empty unit -> converted with standard premix concentrations
  hours: number;                  // number of hourly bins in the series
  vasoStartHour: number;          // first hour with vasopressor running
  outcome: "Alive" | "Expired" | null; // ICU discharge status
  // latest-hour snapshot (at the end of the series) for list views:
  peakNee: number | null;         // max NEE mcg/kg/min
  maxRisk: number | null;         // max model risk (0..1) over the stay
  label?: string;                 // manual entry only: free-text bed/label chosen by the user (never a name)
}

/** data/patients/<id>.json */
export interface PatientDetail extends PatientSummary {
  series: {
    hour: number[];                         // 0..hours-1
    map: (number | null)[];                 // mmHg, hourly median (invasive preferred, else non-invasive)
    hr: (number | null)[];                  // bpm
    spo2: (number | null)[];                // %
    rr: (number | null)[];                  // /min
    temp: (number | null)[];                // °C
    nee: (number | null)[];                 // norepinephrine-equivalent dose mcg/kg/min (0 = documented off, null = unknown)
    agents: string[][];                     // vasopressor agents running in that hour, e.g. ["norepinephrine","vasopressin"]
    doses: Record<string, (number | null)[]>; // per-agent dose: NE/Epi/Phenyl/Dopa mcg/kg/min, vasopressin units/min
    uo: (number | null)[];                  // urine output mL/kg/h: leak-free 6-h ROLLING rate known at the end of hour h (null = <3 h of charts)
    uo3: (number | null)[];                 // same, 3-h window
    uoCharts6: number[];                    // number of urine charts in the last 6 h
    fluidBalanceCum: (number | null)[];     // cumulative net fluid balance mL since admission (null if no I/O)
    gcs: (number | null)[];
  };
  labs: {                                   // sparse: only actual measurements, never interpolated
    lactate: Obs[]; creatinine: Obs[]; platelets: Obs[]; inr: Obs[]; bilirubin: Obs[];
    bicarbonate: Obs[]; wbc: Obs[]; pao2: Obs[]; fio2: Obs[];
  };
  crt: CatObs[];                            // nursing capillary refill: "normal" | "<2s" | ">2s"
  model: {
    modelId: string;                        // which model scored this patient: "fold-0".."fold-4" (eICU, out-of-fold: model never saw this patient's hospital) or "final" (MIMIC external)
    risk: (number | null)[];                // per hour, model probability of escalation in next 6 h (null = not eligible: off vasopressors)
    features: (number | null)[][];          // per hour, feature vector in order of model.featureNames (for in-browser inference)
    contrib: (TopContrib[] | null)[];       // per hour, top-6 SHAP contributions (log-odds), sorted by |value|
    label: (0 | 1 | null)[];                // per hour, observed outcome (escalation within 6 h) — for the "what happened" replay
  };
  rulesPy: string[][];                      // per hour, ids of rules fired by the reference Python rules engine (parity check)
}

export interface Obs { h: number; v: number }          // h = fractional hours since ICU admit
export interface CatObs { h: number; v: "normal" | "<2s" | ">2s" }
export interface TopContrib { f: string; x: number | null; c: number }  // feature id, its value, contribution

/** data/model.json — LightGBM model dumped for in-browser inference */
export interface ModelFile {
  featureNames: string[];
  featureLabels: Record<string, { en: string; ar: string; unit?: string }>;
  objective: "binary";
  baseScore: number;                        // init score in log-odds (usually 0)
  trees: TreeNode[];                        // FINAL model (trained on all eICU): LightGBM dump_model()["tree_info"][i]["tree_structure"]
  foldModels: Record<string, { baseScore: number; trees: TreeNode[] }>; // "fold-0".."fold-4": cross-validation models; use the one named by patient.model.modelId
  threshold: { value: number; label: string }; // operating point used for alerts
  horizonHours: number;                     // 6
  target: string;                           // plain-English target definition
}
/** LightGBM tree_structure node (subset). Missing handling: if value is null/NaN -> go to `default_left ? left : right`
 *  decision_type "<=" : go left if x <= threshold. Leaves have leaf_value. */
export type TreeNode =
  | { split_feature: number; threshold: number; decision_type: "<=" ; default_left: boolean; missing_type: "None" | "NaN" | "Zero"; internal_count?: number; left_child: TreeNode; right_child: TreeNode }
  | { leaf_value: number; leaf_count?: number };
/* internal_count / leaf_count: number of (bagged) training rows reaching the node, from LightGBM dump_model(). Used by the
 * browser TreeSHAP (web/src/engine/shap.ts) exactly as LightGBM pred_contrib uses them. */

/** data/metrics.json — honest evaluation results */
export interface Metrics {
  target: string;
  horizonHours: number;
  internal: EvalBlock;                      // eICU, grouped cross-validation by hospital (out-of-fold)
  external: EvalBlock | null;               // MIMIC-IV demo, never seen in training
  rulesBaseline: EvalBlock;                 // transparent discordance rule evaluated on the same eICU hours
  rulesExternal: EvalBlock | null;          // rules baseline on MIMIC external hours
  alertsDefinition: string;                 // what atThreshold.alertsPerPatientDay counts
  baselines: { name: string; nameAr: string; internal: AucCI; external: AucCI }[]; // model vs logistic regression vs NEE alone vs rules
  subgroups: ({ name: string; nameAr: string } & AucCI)[];                         // e.g. documented-dose vs estimated-dose eICU stays
  featureImportance: { f: string; meanAbsShap: number }[];
  evidence: {
    discordant: { definition: string; eICU: DiscBlock; MIMIC: DiscBlock };
    pressureCost: { definition: string; nPatients: number; pTrend: number; pAdjustedForMap: number; pAdjustedForPeakDose: number; pAdjustedForDoseAndMap: number; spearmanWithPeakDose: number; aucDeath: number;
      tertiles: { tertile: "low" | "mid" | "high"; n: number; deaths: number; mortality: number; ci: [number, number]; medianMap: number; ratioRange: [number, number] }[] };
    mapAlone: { definition: string; pTrend: number; pAdjustedForPressureCost: number; aucDeath: number;
      tertiles: { tertile: "low" | "mid" | "high"; n: number; deaths: number; mortality: number; ci: [number, number] }[] };
  };
  notes: string[];                          // limitations, in English
  notesAr: string[];
}
export interface AucCI { auroc: number; aurocCI: [number, number] | null; nHours: number; nPatients: number }
export interface DiscBlock { hoursMapOk: number; discordantHours: number; escRateDiscordant: number; escRateNot: number; relativeRisk: number; rrCI: [number, number] }
export interface EvalBlock {
  nPatients: number; nHospitals: number; nHours: number; nPositive: number; prevalence: number;
  auroc: number | null; aurocCI: [number, number] | null;
  auprc: number | null; auprcCI: [number, number] | null;
  brier: number | null;
  roc: { fpr: number; tpr: number }[];
  pr: { recall: number; precision: number }[];
  calibration: { pred: number; obs: number; n: number }[];
  atThreshold: { threshold: number; sensitivity: number; specificity: number; ppv: number; npv: number; alertsPerPatientDay: number } | null;
}
