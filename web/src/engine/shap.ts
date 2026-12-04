/**
 * Exact path-dependent TreeSHAP (Lundberg et al. 2018, Algorithm 2) as implemented by LightGBM's Tree::TreeSHAP /
 * pred_contrib: branches are weighted by the training-row counts stored in model.json (`internal_count`, `leaf_count`),
 * the "hot" branch follows the same split decision as prediction (including LightGBM's missing-value routing, see gbdt.ts),
 * and the bias term is each tree's count-weighted expected leaf value.
 * Output: phi[0..nFeatures-1] = contributions (log-odds), phi[nFeatures] = expected value; sum(phi) == raw score.
 * Parity with LightGBM pred_contrib is tested on real patients (tests/shap.test.ts).
 */
import type { TreeNode } from '../contract';
import { goesLeft } from './gbdt';

type Split = Extract<TreeNode, { split_feature: number }>;
type Leaf = Extract<TreeNode, { leaf_value: number }>;
const isLeaf = (n: TreeNode): n is Leaf => (n as Split).split_feature === undefined;

function count(n: TreeNode): number {
  const c = isLeaf(n) ? n.leaf_count : n.internal_count;
  if (c == null) throw new Error('model.json trees lack node counts (internal_count/leaf_count): re-run pipeline/build.py');
  return c;
}

interface PathEl {
  f: number; // feature index (-1 for the root placeholder)
  z: number; // zero fraction
  o: number; // one fraction
  w: number; // permutation weight
}

function extendPath(p: PathEl[], d: number, z: number, o: number, f: number) {
  p[d] = { f, z, o, w: d === 0 ? 1 : 0 };
  for (let i = d - 1; i >= 0; i--) {
    p[i + 1].w += (o * p[i].w * (i + 1)) / (d + 1);
    p[i].w = (z * p[i].w * (d - i)) / (d + 1);
  }
}

function unwindPath(p: PathEl[], d: number, pi: number) {
  const o = p[pi].o;
  const z = p[pi].z;
  let next = p[d].w;
  for (let i = d - 1; i >= 0; i--) {
    if (o !== 0) {
      const tmp = p[i].w;
      p[i].w = (next * (d + 1)) / ((i + 1) * o);
      next = tmp - (p[i].w * z * (d - i)) / (d + 1);
    } else {
      p[i].w = (p[i].w * (d + 1)) / (z * (d - i));
    }
  }
  for (let i = pi; i < d; i++) {
    p[i].f = p[i + 1].f;
    p[i].z = p[i + 1].z;
    p[i].o = p[i + 1].o;
  }
}

function unwoundPathSum(p: readonly PathEl[], d: number, pi: number): number {
  const o = p[pi].o;
  const z = p[pi].z;
  let next = p[d].w;
  let total = 0;
  if (o !== 0) {
    for (let i = d - 1; i >= 0; i--) {
      const tmp = next / ((i + 1) * o);
      total += tmp;
      next = p[i].w - tmp * z * (d - i);
    }
  } else {
    for (let i = d - 1; i >= 0; i--) total += p[i].w / (z * (d - i));
  }
  return total * (d + 1);
}

function recurse(x: readonly (number | null)[], phi: number[], node: TreeNode, depth: number, parent: readonly PathEl[], pz: number, po: number, pf: number) {
  const path: PathEl[] = [];
  for (let i = 0; i < depth; i++) path.push({ ...parent[i] });
  extendPath(path, depth, pz, po, pf);
  if (isLeaf(node)) {
    for (let i = 1; i <= depth; i++) {
      const w = unwoundPathSum(path, depth, i);
      const el = path[i];
      phi[el.f] += w * (el.o - el.z) * node.leaf_value;
    }
    return;
  }
  const sf = node.split_feature;
  const hot = goesLeft(node, x[sf]) ? node.left_child : node.right_child;
  const cold = hot === node.left_child ? node.right_child : node.left_child;
  const w = count(node);
  const hz = count(hot) / w;
  const cz = count(cold) / w;
  let iz = 1;
  let io = 1;
  let pi = 0;
  for (; pi <= depth; pi++) if (path[pi].f === sf) break;
  let d = depth;
  if (pi !== depth + 1) {
    iz = path[pi].z;
    io = path[pi].o;
    unwindPath(path, d, pi);
    d -= 1;
  }
  recurse(x, phi, hot, d + 1, path, hz * iz, io, sf);
  recurse(x, phi, cold, d + 1, path, cz * iz, 0, sf);
}

/** LightGBM Tree::ExpectedValue: count-weighted mean leaf value. */
export function expectedValue(tree: TreeNode): number {
  if (isLeaf(tree)) return tree.leaf_value;
  const total = count(tree);
  let ev = 0;
  const stack: TreeNode[] = [tree];
  while (stack.length) {
    const n = stack.pop()!;
    if (isLeaf(n)) ev += (count(n) / total) * n.leaf_value;
    else stack.push(n.left_child, n.right_child);
  }
  return ev;
}

/** Adds one tree's SHAP values into phi (length nFeatures + 1; last slot = expected value). */
export function treeShap(tree: TreeNode, x: readonly (number | null)[], phi: number[]) {
  phi[phi.length - 1] += expectedValue(tree);
  if (!isLeaf(tree)) recurse(x, phi, tree, 0, [], 1, 1, -1);
}

/** Full SHAP vector for an ensemble: phi[i] per feature, phi[nFeatures] = baseScore + sum of expected values. */
export function shapValues(trees: readonly TreeNode[], baseScore: number, x: readonly (number | null)[], nFeatures: number): number[] {
  const phi = new Array<number>(nFeatures + 1).fill(0);
  phi[nFeatures] = baseScore || 0;
  for (const t of trees) treeShap(t, x, phi);
  return phi;
}

/** True when every node of every tree carries the counts TreeSHAP needs. */
export function hasCounts(trees: readonly TreeNode[]): boolean {
  const ok = (n: TreeNode): boolean => (isLeaf(n) ? n.leaf_count != null : n.internal_count != null && ok(n.left_child) && ok(n.right_child));
  return trees.every((t) => isLeaf(t) || ok(t)); // a single-leaf tree only contributes its value to the bias
}
