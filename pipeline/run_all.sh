#!/usr/bin/env bash
# Reproduce every number in the PerfusionGuard platform from the two open PhysioNet demo ZIPs.
# Expects the unzipped data in <repo>/data/eicu/... and <repo>/data/miiv/... (see README.md).
set -euo pipefail
cd "$(dirname "$0")"
python3 eicu_extract.py      # eICU-CRD Demo -> hourly series of vasopressor-dependent stays
python3 miiv_extract.py      # MIMIC-IV Demo -> same, external test set
python3 build.py             # features, labels, grouped-CV LightGBM, rules baseline, metrics, JSON export
python3 evidence.py          # pressure-cost and discordant-rule analyses -> metrics.json["evidence"]
echo "done -> ../out/data"
