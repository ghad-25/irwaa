/**
 * In-browser LightGBM (binary objective) inference from dump_model() tree_structure JSON.
 * Numerical splits only (decision_type "<="). Missing-value routing follows LightGBM's
 * NumericalDecision exactly:
 *   - missing_type "NaN":  NaN/null -> default_left ? left : right
 *   - missing_type "Zero": NaN/null is treated as 0, and 0 -> default direction
 *   - missing_type "None": NaN/null is treated as 0, then compared normally
 * (For the common "NaN" case this is exactly the contract rule "null/NaN follows default_left".)
 */
import type { ModelFile, TreeNode } from '../contract';

type Split = Extract<TreeNode, { split_feature: number }>;
const K_ZERO = 1e-35;

const isLeaf = (n: TreeNode): n is { leaf_value: number } => (n as { leaf_value?: number }).leaf_value !== undefined && (n as Split).split_feature === undefined;

export function goesLeft(node: Split, raw: number | null | undefined): boolean {
  let x = raw == null || Number.isNaN(raw) ? NaN : raw;
  const mt = node.missing_type ?? 'None';
  if (Number.isNaN(x) && mt !== 'NaN') x = 0;
  if ((mt === 'Zero' && Math.abs(x) <= K_ZERO) || (mt === 'NaN' && Number.isNaN(x))) return !!node.default_left;
  if (node.decision_type && node.decision_type !== '<=') throw new Error(`Unsupported decision_type ${node.decision_type}`);
  return x <= node.threshold;
}

/** Leaf value reached by feature vector x in one tree. */
export function predictTree(tree: TreeNode, x: readonly (number | null)[]): number {
  let n: TreeNode = tree;
  // iterative traversal (trees can be deep)
  for (let guard = 0; guard < 10000; guard++) {
    if (isLeaf(n)) return n.leaf_value;
    const s = n as Split;
    n = goesLeft(s, x[s.split_feature]) ? s.left_child : s.right_child;
  }
  throw new Error('Tree traversal did not terminate');
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Raw score (log-odds) = baseScore + sum of leaves. */
export function rawScore(trees: readonly TreeNode[], baseScore: number, x: readonly (number | null)[]): number {
  let s = baseScore || 0;
  for (const t of trees) s += predictTree(t, x);
  return s;
}

export function predictProba(trees: readonly TreeNode[], baseScore: number, x: readonly (number | null)[]): number {
  return sigmoid(rawScore(trees, baseScore, x));
}

/** Pick the model that scored this patient: "fold-k" (out-of-fold, eICU) or "final" (top-level trees). */
export function treesFor(model: Pick<ModelFile, 'trees' | 'baseScore' | 'foldModels'>, modelId: string | undefined | null): { trees: TreeNode[]; baseScore: number; id: string } {
  if (modelId && modelId !== 'final') {
    const fm = model.foldModels?.[modelId];
    if (!fm) throw new Error(`Model "${modelId}" not found in model.json foldModels`);
    return { trees: fm.trees, baseScore: fm.baseScore ?? 0, id: modelId };
  }
  return { trees: model.trees, baseScore: model.baseScore ?? 0, id: 'final' };
}

/**
 * Per-hour browser risk for a patient. Hours where the pipeline marks the patient not eligible
 * (risk === null, i.e. off vasopressors) stay null so the UI never shows a score the pipeline would not.
 */
export function riskSeries(
  model: Pick<ModelFile, 'trees' | 'baseScore' | 'foldModels'>,
  modelId: string,
  features: readonly (readonly (number | null)[] | null)[],
  eligible: readonly (number | null)[],
): (number | null)[] {
  const { trees, baseScore } = treesFor(model, modelId);
  return features.map((x, h) => (x && eligible[h] != null ? predictProba(trees, baseScore, x) : null));
}
