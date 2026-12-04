# CRT tool: capillary refill time from a fingertip video

Part of the PerfusionGuard AI hackathon prototype. **For research only. This is not a medical device and it has not been clinically validated.** Smartphone CRT measurement is still being studied elsewhere, for example the registered studies *Capillary Refill Time Measurement Utilizing Mobile Application in Children* (ClinicalTrials.gov NCT05472116) and *Smartphone Application for Automated Measurement of Capillary Refill Time* (NCT07473869). A number from this tool should prompt a bedside check. It does not replace one.

## Files

| File | What it is |
|---|---|
| `CrtTool.tsx` | React component (default export and named `CrtTool`). Has a video mode and a manual-timer mode. Styles are scoped inline in a `<style>` block. |
| `signal.ts` | Pure signal-processing functions with no DOM access. Also includes a synthetic-curve generator used by the tests. |
| `signal.test.ts` | Vitest unit tests. They import only `./signal` and `vitest`. |
| `i18n.ts` | Arabic and English strings, plus the quality-issue messages. |

## Usage

```tsx
import CrtTool from './crt/CrtTool';

<CrtTool
  lang="ar" // or "en"; Arabic renders with dir="rtl"
  onResult={(r) => save(r)} // { seconds, category: 'normal'|'delayed', confidence: 'high'|'low', method: 'video'|'manual' }
/>;
```

`onResult` is called only when the user presses **Use this result**. `seconds` is rounded to 0.01 s. All numbers use Western digits.

Theming: the component reads optional host CSS variables, each with a built-in fallback: `--pg-accent`, `--pg-accent-ink`, `--pg-accent-soft`, `--pg-surface`, `--pg-surface-2`, `--pg-text`, `--pg-text-muted`, `--pg-border`, `--pg-good`, `--pg-warning`, `--pg-warning-soft`, `--pg-focus`, `--pg-plot-muted`. Dark-mode fallbacks come from `prefers-color-scheme`. Touch targets are at least 44 px, focus is visible, and the layout works at 360 px width.

## Hosting constraints

The tool runs inside a sandboxed iframe, so the camera API (`getUserMedia`) is not used. Video comes from `<input type="file" accept="video/*" capture="environment">`. On a phone this opens the native camera to record; on a desktop it opens a file picker. The video is read through a local `blob:` URL and analysed in the page. Nothing is uploaded or downloaded, the tool makes no network requests, and it never calls `alert` or `confirm`.

## Recording protocol (shown in the UI)

This follows the ANDROMEDA-SHOCK CRT technique, adapted for video:

1. Use steady light and hold the phone still. The pad of the index finger (ventral surface of the distal phalanx) should fill the frame.
2. Start recording 1–2 s **before** pressing. This captures the pre-press skin colour, which becomes the preferred reference level.
3. Press with a glass slide (or firm fingertip pressure) until the skin blanches. Hold for about 10 s.
4. Release, and keep filming for **at least 5 s** without moving.

## Method

### 1. Frame decoding (`CrtTool.tsx`)

- **Primary path:** the video plays at 1× and `requestVideoFrameCallback` reads one sample per presented frame, timestamped with `mediaTime`.
- **Fallback:** if `requestVideoFrameCallback` is missing, or playback was throttled (under 12 fps, or less than 80% of the duration covered), the tool seeks through the video at 20 fps. Repeated identical frames are dropped.
- **Sampling:** each frame's square region of interest (ROI) is drawn into a 64×64 canvas. The tool records mean R, G, B, luma, and the fraction of clipped pixels (any channel ≥ 250).
- **ROI:** the default is a centred square, 30% of the shorter side. The user can drag it, move it with the arrow keys (Shift moves in larger steps), and resize it from 15% to 60%. A slider scrubs the preview frame.
- **Duration fix:** WebM files from MediaRecorder can report `duration = Infinity`. The tool works around this by seeking to the end once.

### 2. Blanching signal (`signal.ts`)

The tool uses **red chromaticity, r = R / (R + G + B)**, for three reasons:

- Haemoglobin absorbs green and blue far more than red. Blood-filled skin therefore has a high red share, and blanched skin (blood pushed out) has a lower red share and looks paler or yellowish. Refill shows up as r going back up.
- Dividing by R+G+B cancels any **global brightness scaling**. That covers phone auto-exposure, auto-gain, and the fact that blanched skin is brighter. A raw channel such as G or R alone would mix exposure changes with perfusion changes.
- It is a single, bounded, easily explained number, and judges can read it directly from the plot.

Trade-off: a ratio does not change linearly with the physical colour mix. "90% of the way back" in r is close to, but not exactly, 90% of the way back in RGB. White-balance or tint changes still affect r, because they are not uniform scalings.

### 3. Processing steps

1. **Clean and resample:** sort samples, remove duplicate timestamps, and estimate the frame rate from the median frame interval. Resample linearly onto a uniform grid at that rate (clamped to 5–60 fps).
2. **Smooth:** a centred moving median (about 0.2 s) removes motion spikes, then a centred moving mean (about 0.13 s) removes jitter. Both are centred, so they add no time lag.
3. **Find maximal blanching:** take the global minimum of the smoothed signal. The press plateau is the contiguous region around it that stays within 25% of the depth above the minimum.
4. **Pre-press baseline:** used if the video starts at least 0.5 s before the plateau. Its level is the median of the frames before the plateau, with a 0.3 s transition margin. It counts only if it sits clearly above the blanched level (by at least the minimum depth and at least 6× the noise).
5. **Reference skin-colour level:**
   - If a baseline exists, the reference is the **pre-press baseline**. This matches the clinical definition of colour returning to normal, and it does not depend on how long the user kept filming.
   - Otherwise, it is the **post-recovery plateau**: the median of the last 1 s. This applies only when an exponential fit of the recovery shows less than 2% of the rise is still to come.
   - Otherwise, it is the **fitted asymptote** of `A − C·exp(−(t−t₀)/τ)` (grid search over τ, least squares for A and C). If more than 5% of the rise was still missing, the result is flagged `no_plateau` (low confidence).
6. **Blanched level:** first estimated from the last second of the plateau. It is then re-estimated from the second just before the detected release. With slow refill, the 25% plateau region includes part of the rise, which otherwise biases this level upward.
7. **Release** (end of maximal blanching): find the first sustained crossing (at least 0.3 s) of the 10% level after the minimum. Fit a line through the 10% and 30% crossings and extrapolate it back to the blanched level. For an exponential recovery this lands within about 0.02 τ of the true release, avoiding the lag a plain threshold would add.
8. **Recovery:** the first time the smoothed signal reaches **blanched + 0.9 × (reference − blanched)**. The curve is flattest there, so noise has the largest effect. The crossing is refined with a local quadratic fit on the median-filtered signal, using a window of ±0.6 × the elapsed time, capped at 2 s.
9. **Result:** **CRT = recovery − release.** The category is `normal` if CRT ≤ 3.0 s and `delayed` if CRT > 3.0 s (ANDROMEDA-SHOCK threshold).
10. **Uncertainty:** an approximate 1-SD value from frame-to-frame noise, computed as level error (reference, blanched, local fit) divided by the slope at the crossing. The scale factor (2.4) was calibrated against Monte-Carlo runs on synthetic curves, where predicted and observed SD agree within about 20%. It does **not** include slow drift, lighting changes, or motion, so treat it as a lower bound.

If the 90% level is never reached, the tool extrapolates the crossing from the exponential fit, or reports the time to the end of the video as a lower bound. These results are shown with "≈" and marked low confidence.

### Quality checks (each one sets `confidence: 'low'` and shows a reason)

| Code | Trigger |
|---|---|
| `too_short` | Total under 4 s, or under 2 s filmed after release |
| `low_fps` | Source frame rate under 10 fps |
| `shallow_blanching` | Depth under 0.012 in r units, or under 6× the noise SD |
| `saturated` | More than 10% of frames have more than 10% of ROI pixels clipped |
| `too_dark` | More than 10% of frames have ROI luma under 25/255 |
| `motion` | 2 or more frame-to-frame jumps in r larger than max(8× noise, 0.25× depth), counted during hold and recovery (the press itself and ±0.2 s around the release are excluded) |
| `no_plateau` | No baseline, and the colour had not settled by the end of the video |
| `no_recovery` | The 90% level was never reached, or no recovery at all |
| `no_release` | No sustained rise out of the blanched plateau |
| `reference_mismatch` | Pre-press baseline and end plateau differ by more than 30% of the depth (lighting changed) |
| `noisy` | Estimated 1-SD uncertainty above 0.25 s |

The **manual timer** gives `method: 'manual'` and `confidence: 'high'`, as specified. Its accuracy depends on the clinician's reaction time, which adds roughly 0.2–0.3 s at each tap.

## Tests

Run in the sandbox with `npx vitest run`, which runs 32 tests on synthetic curves:

- **Clean exponential recovery at 30 fps:** CRT of 1.5, 2.8, and 4.5 s, each within ±0.25 s. The release time is also checked.
- **Baseline present vs absent:** both give the same answer. With no baseline and a short tail, the tool switches to the fitted asymptote and flags `no_plateau`.
- **Noise:**
  - Mild noise: every case within ±0.25 s.
  - Heavier noise (20 seeds per CRT): mean bias at most 0.1 s, at least 85% of cases within ±0.25 s, and every error within 3× the tool's own stated uncertainty.
  - Very noisy input is flagged `noisy`.
  - Also covered: 15 fps input and jittered timestamps.
- **Low-confidence cases:** shallow blanching, partial recovery, no recovery, motion spikes (flagged, while the estimate stays within ±0.3 s), too short, under 10 fps, saturated, too dark, almost no frames, and a static scene with no press.

How the synthetic curves are built: chromaticity moves exponentially from the blanched value to the perfused value, with τ = CRT / ln 10, so the 90% point falls exactly at the stated CRT. A separate brightness change (blanched skin is brighter) is layered on top, which r should ignore.

**End-to-end check (dev only; the test files are not shipped):** synthetic finger videos were encoded with ffmpeg and run through the component in headless Chrome:

| Video | Decoding path | True CRT | Measured |
|---|---|---|---|
| VP9 | `requestVideoFrameCallback` | 4.2 s | 4.24 s |
| H.264 | `requestVideoFrameCallback` | 2.4 s | 2.56 s |
| H.264 | seek fallback | 2.4 s | 2.57 s |

Decoding the same H.264 file offline with ffmpeg also gives 2.62 s. The +0.2 s offset therefore comes from the codec's lossy YUV 4:2:0 colour path, which slightly distorts chromaticity, and not from the detection logic. This is a small example of the colour-pipeline error real recordings will have.

## Limitations

- **Not validated** against clinician-measured CRT or any reference standard. Thresholds were tuned on synthetic data only.
- **Lighting:** flicker (mains-powered LEDs), mixed light sources, and shadows from the slide or the examiner's hand all change the colour. Use steady, diffuse light. A torch held at a fixed distance is better than room light.
- **Camera processing:** auto-exposure is mostly cancelled by chromaticity, but **auto white balance**, tone mapping, HDR, and video compression change colour in non-uniform ways and can shift the 90% point by a few tenths of a second. Locking exposure and white balance would help, but a file-input capture cannot control them.
- **Skin tone:** darker skin (more melanin) reduces the visible blanching contrast. The tool will flag `shallow_blanching` more often, and a measurement may be impossible. Performance across Fitzpatrick types has not been studied. Do not assume equal accuracy.
- **Motion:** movement of the phone or finger shifts the ROI onto different tissue. The median filter removes short spikes, and longer drift is flagged only when it causes large jumps.
- **Pressure and protocol:** the force applied, its duration, finger temperature, ambient temperature, and limb position all change CRT physiologically. The tool cannot see or control any of these.
- **Glass slide optics:** reflections and the slide entering or leaving the view can change the signal at the moment of release. The ±0.2 s window around release is excluded from the motion check for this reason.
- **Definition:** "90% return of red chromaticity" is one engineering definition of colour return. Clinicians judge colour by eye, so the two will differ.
- **Rotation metadata:** portrait videos depend on the browser applying the rotation flag consistently to both `<video>` and canvas. Current Chrome and Safari do.
