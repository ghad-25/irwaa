import { describe, expect, it } from 'vitest';
import type { TreeNode } from '../src/contract';
import { predictProba, predictTree, rawScore, sigmoid, treesFor } from '../src/engine/gbdt';

const leaf = (v: number): TreeNode => ({ leaf_value: v });
const tree: TreeNode = {
  split_feature: 0, threshold: 1.5, decision_type: '<=', default_left: false, missing_type: 'NaN',
  left_child: { split_feature: 1, threshold: 0, decision_type: '<=', default_left: true, missing_type: 'NaN', left_child: leaf(-1), right_child: leaf(-0.5) },
  right_child: leaf(2),
};

describe('gbdt (LightGBM tree traversal)', () => {
  it('routes by x <= threshold (equal goes left)', () => {
    expect(predictTree(tree, [1.5, -1])).toBe(-1);
    expect(predictTree(tree, [1.5000001, -1])).toBe(2);
    expect(predictTree(tree, [0, 5])).toBe(-0.5);
  });
  it('missing values (null/NaN) follow default_left for missing_type NaN', () => {
    expect(predictTree(tree, [null, 5])).toBe(2); // root default_left=false -> right
    expect(predictTree(tree, [NaN, 5])).toBe(2);
    expect(predictTree(tree, [1, null])).toBe(-1); // child default_left=true -> left
    expect(predictTree(tree, [1])).toBe(-1); // out-of-range index = missing
  });
  it('missing_type None treats missing as 0; Zero routes 0 and missing to default', () => {
    const tNone: TreeNode = { split_feature: 0, threshold: -1, decision_type: '<=', default_left: true, missing_type: 'None', left_child: leaf(1), right_child: leaf(2) };
    expect(predictTree(tNone, [null])).toBe(2); // 0 > -1 -> right, despite default_left
    const tZero: TreeNode = { split_feature: 0, threshold: 5, decision_type: '<=', default_left: false, missing_type: 'Zero', left_child: leaf(1), right_child: leaf(2) };
    expect(predictTree(tZero, [0])).toBe(2);
    expect(predictTree(tZero, [null])).toBe(2);
    expect(predictTree(tZero, [3])).toBe(1);
  });
  it('sums trees + baseScore and applies the sigmoid', () => {
    expect(rawScore([tree, tree], 0.25, [2, 0])).toBeCloseTo(4.25, 12);
    expect(predictProba([tree], 0, [0, 0])).toBeCloseTo(1 / (1 + Math.exp(1)), 12);
    expect(sigmoid(0)).toBe(0.5);
    expect(predictTree(leaf(0.3), [])).toBe(0.3);
  });
  it('selects fold model by modelId; "final" uses top-level trees', () => {
    const m = { trees: [leaf(1)], baseScore: 0, foldModels: { 'fold-0': { baseScore: 0.5, trees: [leaf(2)] } } };
    expect(treesFor(m, 'final').trees[0]).toEqual(leaf(1));
    expect(treesFor(m, 'fold-0').baseScore).toBe(0.5);
    expect(() => treesFor(m, 'fold-9')).toThrow();
  });
});
