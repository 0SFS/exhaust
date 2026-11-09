# Exact spatial sampling with less repeated work — 9 November 2026

Baseline: exhaust `acd49fa55164bdd1c01bd218d628b2c03f3e291f`.
Continues [prompt 08](https://github.com/0SFS/fly/blob/main/docs/performance/2026-11-05/prompts/08-exhaust-cpu.md).
Changes are confined to `src/engineGasOptics.ts` and its sampling tests.

## What changed

The field's bilinear interpolation used to locate both axes at every node:
2,048 times for a 64×32 field. Every column has the same axial coordinate
in all rows, and every row has the same radial coordinate in all columns.
The evaluator now locates each column's axial cell once and each row's
radial cell once. Both public point sampling and the field use the same
bilinear-sum helper. Its four basis rows and `1 - fraction` terms are read
once per cell, with the original multiplication and addition order.

The cold and hot spectral samples each keep their last exact temperature
within this one evaluation. Neighboring nodes with the same temperature
reuse the three emitted XYZ values. Each cache uses `Object.is`; it has no
rounding, tolerance, cross-frame state or change to the optical model.
Copying a cold sample into hot scratch updates the hot stamp too.

The original field dimensions, valid/invalid branches, budgets, Float32
storage rounding, independent returned arrays and diagnostics are retained.
Nothing changes quadrature, cadence, shader code, aircraft geometry or
quality settings. This is still the synchronous TypeScript evaluator; it
does not claim to implement the separate Rust/worker proposal.

## Exactness

The retained old/new harness compares every returned scalar, array element
and object key with `Object.is`: **7,435,796 scalars over 281 cases, all
identical**. It covers the current and archived optical profiles, dry and
reacting inputs, 7 source temperatures, explicit/non-explicit flow domains,
5 square/non-square dimensions (8×8 through 64×64), and an additional long
plume outside the authored basis range. It compares full retained fields,
not only rendered RGBA values.

`tests/engineGasOptics.sampling.test.ts` keeps the original point-by-point
basis formula as an independent reference. It checks all four basis
channels at boundaries, signed zero, non-finite and out-of-domain inputs.
It independently reconstructs each node's source temperatures, uncached
spectral sampling, particle RGB and Float32 absorption for current, archived
and synthetic profiles. The synthetic field repeats a hot temperature on
both sides of a cold-only node, catching a stale hot-cache stamp.

Negative controls for zero axial/radial fractions, ignoring the cold sample's
temperature key and omitting the hot-stamp change are all caught. The fly
optics tests also retain independent field ownership, conservation budgets,
endpoints and cold/invalid temperature behavior.

Organization-wide lint, fly typecheck and production build passed. The full
flight/package suite passed 3,680 tests, with 4 expected failures and 1
skipped; the final focused suite passed all 27 tests.

## Measurements

Apple M5. Node 26.9.0 and headless Chrome 156.0.8078.80. No CPU throttle.
AC power was observed afterward; no thermal/performance warning was recorded
by `pmset`. Temperature was not sampled during the runs. The shared
performance lock serialized the comparisons.

The complete evaluator is timed, including array allocation, geometry
weight handling, interpolation, optical accounting and output construction.
F135 profile, 64×32 nodes, 288.15 K ambient, 0.6 m radius, 6 m exterior,
explicit [-2, 6] m curved-support domain, 1,600–1,799 K changing source
state and changing fuel flow. The moving case edits the radii of all three
flow sections each iteration. Dry has no burned afterburner fuel; reacting
has 1 kg/s. Every comparison alternates arm order over nine rounds.

Medians, microseconds per evaluation:

| Case | Node before | Node after | Chrome before | Chrome after |
| --- | ---: | ---: | ---: | ---: |
| Dry | 214.4 | 166.8 | 207.5 | 163.1 |
| Reacting | 287.4 | 244.5 | 308.1 | 248.7 |
| Moving domain | 353.5 | 293.8 | 385.6 | 321.3 |
| A/A reacting control | 285.4 | 286.1 | 291.2 | 288.1 |

Node: 60 warm-up evaluations per arm, then 200 per timed arm per round.
Chrome: two 160-evaluation warm-up rounds, then nine rounds of 160 per arm.
The retained change is 15–22% faster in Node and 17–21% faster in Chrome;
A/A medians differ by 0.3% and 1.1%, respectively. A preceding axes-only
experiment saved 9–11% in Node; exact neighboring-temperature reuse adds
to that improvement. Raw rounds: [spatial-sampling.json](spatial-sampling.json).

These are kernel/evaluator CPU measurements with synthetic physical inputs,
not a full F-35B flight, GPU timing, frame rate, battery or SD835 result.
The geometry still changes in the moving-domain case, so the result does
not depend on a parked nozzle or a cross-frame geometry cache hit.

The reproduction scripts and frozen source baselines are retained with
[fly's session evidence](https://github.com/0SFS/fly/blob/main/docs/performance/2026-11-09/session-handoff.md).
Local scratch: `exhaust/build/perf-20261109/` and
`fly/build/perf-20261109/`. No FOSS Earth sources were edited.
