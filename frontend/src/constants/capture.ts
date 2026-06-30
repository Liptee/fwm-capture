export const FIXED_CAPTURE_MODE = '2048x1536@60'

export const CAPTURE_MODES = [
  { id: '2048x1536@60', label: '2048×1536 @ 60 fps' },
  { id: '2048x1024@60', label: '2048×1024 @ 60 fps' },
] as const

export function fpsFromMode(mode: string): number {
  const match = mode.match(/@(\d+(?:\.\d+)?)$/)
  return match ? Number(match[1]) : 60
}

export const DEFAULT_BINNING = { horizontal: 1, vertical: 1 } as const

export const BINNING_OPTIONS = [
  { id: '1x1', horizontal: 1, vertical: 1, label: '1×1 (без биннинга)' },
  { id: '2x2', horizontal: 2, vertical: 2, label: '2×2 (4 пикселя → 1)' },
] as const

// Sensor (full-res) coordinates. With 2x2 binning the camera output covers
// binned rows 527-647 (= 120 spectral channels) across the full width.
export const DEFAULT_ROI = {
  x: 0,
  y: 1054,
  width: 2048,
  height: 240,
}
