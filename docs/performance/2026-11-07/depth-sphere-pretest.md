# Exhaust depth candidates: a sphere pre-test measured — 7 November 2026

Step 1 of [prompt 08](https://github.com/0SFS/fly/blob/main/docs/performance/2026-11-05/prompts/08-exhaust-cpu.md)
of fly's 5 November phone audit. Status: **no gain, not built**. Production
source and tests are unchanged. Ledger: P-134. Baseline: exhaust `e3d4a71`.
The [27 October note](../2026-10-27/depth.md) rejected other changes to the
same projection.

## The proposal

Before each frame, `pendingNow()` in `src/engineExhaustDepth.ts` walks every
mesh in the scene. It brings each mesh's world matrix up to date, then
projects the 8 corners of its world box against the plume's rectangle on
screen. The prompt proposed a cheaper test in front of the corners: the
mesh's bounding sphere against the plume's sub-frustum. It reasoned that "the
projection part cost 7.8–14.6 ms/s on the M5 on 22 October".

## What the pass's time is

Scratch in ignored `build/depth-pretest/`. `scene.mjs` builds a flight-like
scene on Babylon 8.56.2's `NullEngine` in Node 26.9.0, on an Apple M5:

- an aircraft of 260 parts nested up to 7 deep, which moves and turns each
  frame, with the plume at its tail;
- a chase camera;
- 300 terrain tiles of 17 × 17 vertices, either frozen, or under a parent
  that moves each frame.

That is 561 meshes. Each frame is a `scene.render()`. `shift.mjs` times the
pass's observer and Babylon's own `_evaluateActiveMeshes`, in alternating
blocks of 500 frames with the pass on and off, 3 processes per case. In µs
a frame:

| | Pass | Babylon's evaluation, pass on | Pass off | `scene.render()`, pass on | Pass off |
| --- | ---: | ---: | ---: | ---: | ---: |
| Terrain frozen | 115.5–115.9 | 88.1–89.6 | 138.2–140.1 | 299.8–300.8 | 187.8–189.9 |
| Terrain moving | 188.9–192.6 | 119.6–121.5 | 204.0–209.2 | 406.0–410.6 | 254.6–260.5 |

- With the pass on, Babylon's evaluation takes 51 µs less (frozen terrain)
  or 85 µs less (moving terrain).
- Scene observers run before Babylon advances the render id
  (`onBeforeRenderObservable` comes before `_renderForCamera` in `Scene.render`).
  The pass brings moved matrices and their bounding boxes up to date there.
  Babylon then finds them synchronized and does not compute them again.
  About 45 % of the pass's time is that work, moved earlier in the frame.
  Most of what the October profiles counted as projection is these matrices.
- In this scene the pass adds about 60 µs a frame with the terrain frozen and
  105 µs with it moving, beyond what Babylon would do anyway.

A CPU profile of the pass with the terrain frozen (`within.cjs`, samples
under `pendingNow`): 77–83 % of its samples are under `projectedBounds`.
Most of those are matrix and bounding-box updates
(`refreshChangedWorldMatrix`, `computeWorldMatrix`, `BoundingBox._update`,
`TransformCoordinatesFromFloatsToRef`). `projectedBounds`'s own lines are
11 %, and `pendingNow`'s own lines 13–17 %. Babylon's real
`DepthRenderer.isReady` is 0.3 %.

## The pre-test

`sphere.ts` is a variant of the pass for timing only: it is not exact.
It computes the plume's four side planes and its near plane once per frame
from the projected rectangle and the two-texel margin. For each mesh it
tests Babylon's world bounding sphere against those planes. It skips the
corners for a mesh whose sphere lies wholly in front of the camera and
wholly outside a side plane or behind the plume. Babylon's `radiusWorld` is
not a bound under rotation with unequal scaling. An exact version would need
its own sphere and a rounding margin.

It rejects 344 of the 354 meshes the corner test rejects in a frame, on
average. Both keep the same 205 or so. The published lists of 193 to 234
meshes are the same in each of 1,500 frames per case (`samelists.mjs`).
Per frame, 3 interleaved processes each, `profile.mjs`, in µs:

| | Pass | With the pre-test |
| --- | ---: | ---: |
| Terrain frozen | 112.3–114.8 | 107.3–109.7 |
| Terrain moving | 191.1–192.9 | 198.3–200.7 |

- Skipping the corners of 344 meshes saves 4–6 µs a frame with the terrain
  frozen. That is about 30–40 ns of corner work for each mesh, half of which
  the sphere test spends itself.
- With the terrain moving, the pre-test costs 6–9 µs a frame more. A mesh
  that passes it brings its matrix up to date and checks its
  synchronization a second time.
- A first version that computed the planes for each mesh saved 1–3 µs with
  the terrain frozen and cost 12 µs more with it moving.

Its best case is 4–6 µs a frame here. An exact version needs its own sphere,
a proved rounding margin, a differential test and mutants. That is not worth
it, so it was not built.

## Where the pass's own time is

What the pass adds is per-mesh bookkeeping over the whole scene:

- `isEnabled` and `isSynchronized`, which walk each mesh's ancestors;
- the early-return `computeWorldMatrix` call;
- the bounding info and the corners;
- for candidates, each submesh's material checks.

Babylon's own evaluation does the same walk again later in the frame. A
smaller pass would visit fewer meshes. For example, it could keep a list of
the meshes that can draw depth and update it when meshes are added, removed
or enabled. That list must keep the candidates in `scene.meshes` order, as
the published render list is compared in that order. Not attempted.

These are Node timings on a `NullEngine`, not frame-rate claims. The pass's
cost in a browser, with the app's real scene, was not measured for this
note.
