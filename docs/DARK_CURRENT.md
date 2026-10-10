# Dark-current profiles

The **Темновые токи** page collects reusable native dark-frame maps. Close the
lens, let the camera reach a stable operating temperature, enter exposure and
gain ranges, and review the collection plan before starting.

Each configuration averages distinct fresh Mono8 or Mono16 frames after
discarding settling frames. The exposure grid is logarithmic and the gain grid
is linear. The default grid has 9 exposure points, 5 gain points, both signal
depths and 1×1 / 2×2 binning: 180 configurations, with 16 averaged frames per
configuration. Narrow the ranges or grid when fewer settings are needed.

The page shows configuration and frame counts, a conservative storage estimate,
and an initial time estimate. During collection, progress and remaining time
are updated from measured configuration durations. Hardware reconfiguration,
long exposures and disk writes affect the estimate. Cancellation waits for the
current camera/file operation to stop; an incomplete profile is not published.
The previous preview and camera settings are restored after collection.

Profiles are stored in `data/dark_current/` (under the desktop application's
user-data directory). Only averaged float32 maps and metadata are saved;
individual captured frames are not retained. Completed profiles can be renamed
or deleted without changing existing HSI cubes.

## Apply a profile

On **Сборка HSI**, select profile correction and choose a saved profile. The
builder reads the recording's actual exposure and gain from its metadata:

- At a measured configuration, it uses the corresponding native mean map.
- Between measured values, it interpolates neighboring maps in exposure and
  gain. This is an estimate within the measured range, not an extrapolation.
- Camera serial number, mode (including its requested FPS), native dimensions,
  signal depth, binning and sensor ROI must match. Different requested FPS or
  ROI configurations require a separately collected profile.
- Missing camera identity, unconfirmed exposure/gain, incompatible geometry,
  missing grid corners, damaged map files and values outside the measured range
  produce an explicit build error.

The dark mean uses the same orientation, spectral ROI, rotation and arbitrary
spectral sampling rows as the recording. Fractional map values are preserved
during interpolation; subtraction clips negative results and preserves the
cube's original integer signal depth. TIFF and ENVI output metadata record the
profile, selected measurements and interpolation weights.

Existing correction from a separate dark RAW/video recording remains available.
File correction and profile correction are mutually exclusive. Older recordings
without camera identity/readback metadata can still use the separate-file path.

## Limits

The collection covers the selected mode, sensor ROI, signal depths and binning
settings. It does not measure every possible camera setting or compensate for
temperature changes. Collect a new profile after substantial temperature or
hardware changes. Dense sampling improves coverage of nonlinear signal changes;
interpolation does not establish an independently measured correction value.

No new Python or frontend dependencies are needed. Acquisition uses the existing
Aravis / IC4 camera preview transport with JPEG encoding disabled for collection.
Camera configuration, recording and spectral calibration cannot run concurrently
with dark-current acquisition. Desktop shutdown cancels and joins acquisition
before releasing the camera.
