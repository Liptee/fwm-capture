
export interface ZifonPort {
  device: string
  description: string
  serial_number: string | null
}

export interface ZifonPoint {
  h: number
  v: number
  h_raw: number
  v_raw: number
}

export interface ZifonStatus {
  center: { h: number; v: number } | null
  firmware_version: string | null
  capabilities: { vertical: boolean; points: boolean; scan: boolean; vertical_poll?: boolean; link_diag?: boolean; experimental: boolean }
  reserved_by: string | null
  control_ready: boolean
  scan: { direction: 'left' | 'right'; requested_deg: number; progress_deg: number; origin_h: number; phase: string } | null
  points: { A: ZifonPoint | null; B: ZifonPoint | null }
  control_mode: 'live' | 'legacy'
  command_queue_ms: number | null
  last_operation: { kind: string; value: number; result: Record<string, string> } | null
  connected: boolean
  port: string | null
  phase: string
  operation: string | null
  h: number | null
  v: number | null
  h_raw: number | null
  v_raw: number | null
  h_speed: number | null
  v_speed: number | null
  age_ms: number | null
  fresh: boolean
  head_connected: boolean
  stable_probe: boolean
  max_gap_ms: number | null
  feedback_count?: number | null
  radio_gap_count?: number | null
  can_control: boolean
  may_be_moving: boolean
  fault: boolean
  error: string | null
  last_result: string | null
}

export interface CameraStatus {
  connected: boolean
  model: string | null
  serial: string | null
  vendor: string | null
  usb_speed: string | null
  preview_active: boolean
  recording_active: boolean
  dark_current_active?: boolean
  exposure_scan_active?: boolean
  error: string | null
}

export interface CaptureMode {
  id: string
  width: number
  height: number
  fps: number
  pixel_formats: string[]
}

export interface CameraProperty {
  id: string
  type: string
  value: number | string | boolean
  min?: number | null
  max?: number | null
  unit?: string | null
  writable: boolean
}

export interface ZifonScanStatus {
  phase: string
  result: 'completed' | 'cancelled' | 'failed' | null
  direction: 'left' | 'right'
  speed: number
  requested_deg: number
  progress_deg: number
  origin_h: number | null
  current_h: number | null
  stop_confirmed: boolean
  telemetry_path: string
  error: string | null
}

export interface RecordingConfig {
  zifon_scan?: { direction: 'right'; speed: number; angle_deg: number; center_h?: number }
  exposure_us: number
  pixel_format: string
  recording_format?: 'raw' | 'avi' | 'mkv'
  gain_db?: number | null
  mode?: string | null
  binning?: Binning
  roi?: Roi | null
  max_duration_s?: number | null
  output_name?: string | null
  calibration_profile?: string
  frame_orientation?: string
}

export interface ExposureScanRequest {
  scan: NonNullable<RecordingConfig['zifon_scan']>
  mode: string
  pixel_format: 'mono8' | 'mono16'
  binning: Binning
  roi?: Roi | null
  exposure_us: number
  gain_db: number
  gain_min_db?: number
  gain_max_db?: number
  y_start: number
  y_end: number
  max_exposure_us?: number
  dark_current_profile?: string | null
}

export interface ExposureScanJob {
  job_id: string
  status: 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed'
  phase: string
  pass_index: number
  direction: 'left' | 'right'
  progress_deg: number
  request: ExposureScanRequest
  original: { exposure_us: number; gain_db: number } | null
  recommended: { exposure_us: number; gain_db: number } | null
  recommended_pass_index?: number | null
  brightness_method?: string
  fallback_used?: boolean
  verified: boolean
  restored: boolean
  camera_serial: string | null
  left_h: number
  right_h: number
  exposure_cap_us?: number
  report_path: string | null
  error: string | null
  warnings: string[]
  passes: Array<{ pass_index: number; direction: 'left' | 'right'; frames: number;
    minimum: number; maximum: number; bright_fraction: number; near_clipped_fraction: number;
    full_scale?: number; peak_fraction?: number; near_clipped_pixels?: number; clipped?: boolean;
    settings: { exposure_us: number; gain_db: number } }>
}

export interface Roi {
  x: number
  y: number
  width: number
  height: number
}

export interface Binning {
  horizontal: number
  vertical: number
}

export interface RecordingDiagnostics {
  backend?: string | null
  acquisition?: string | null
  requested_fps?: number | null
  actual_fps?: number | null
  camera_fps?: number | null
  device_fps?: number | null
  writer_fps?: number | null
  delivered_frames?: number | null
  written_frames?: number | null
  frame_number_gaps?: number | null
  io_dropped_frames?: number | null
  dropped_frames?: number | null
  io_queue_depth?: number | null
  io_queue_peak?: number | null
  queue_capacity?: number | null
  native_pool_size?: number | null
  frame_bytes?: number | null
  write_ms_avg?: number | null
  write_ms_p95?: number | null
  write_ms_max?: number | null
  capture_elapsed_s?: number | null
  drain_elapsed_s?: number | null
  close_elapsed_s?: number | null
  processing_elapsed_s?: number | null
  actual_format?: 'raw' | 'avi' | 'mkv' | 'png' | null
  actual_codec?: string | null
  pixel_layout?: string | null
  stream_statistics?: {
    delivered?: number | null
    transmission_errors?: number | null
    underruns?: number | null
    ignored?: number | null
  } | null
  warnings?: string[]
}

export interface RecordingStatus {
  zifon_scan?: ZifonScanStatus | null
  recording_id: string
  status: string
  elapsed_s: number
  capture_elapsed_s?: number | null
  processing_elapsed_s?: number | null
  diagnostics?: RecordingDiagnostics | null
  frame_count: number
  duration_s?: number | null
  file_path?: string | null
  metadata_path?: string | null
  source_data_type?: string | null
  error?: string | null
}

export interface BuildParams {
  source_path: string
  metadata_path?: string | null
  data_source?: string | null
  calibration_profile?: string
  output_name?: string | null
  output_format?: 'tiff' | 'envi'
  dark_current_path?: string | null
  dark_current_profile?: string | null
  roi_y_start?: number | null
  roi_y_end?: number | null
}

export interface BuildJobStatus {
  job_id: string
  status: string
  progress: number
  stage?: string | null
  message?: string | null
  error?: string | null
}

export interface HsiInfo {
  hsi_id: string
  hsi_path: string
  hdr_path?: string | null
  output_format?: string
  bands: number
  width: number
  height: number
  wavelengths_nm: number[]
}

export interface FileEntry {
  name: string
  path: string
  size_bytes?: number | null
  hsi_id?: string
  format?: string
  hdr_path?: string | null
}

export interface PreviewStatistics {
  min: number | null
  max: number | null
  roi_y_start?: number
  roi_y_end?: number
  frame_height?: number
  bit_depth: 8 | 16
  raw_max?: number | null
  raw_near_clipped_pixels?: number
  dark_current?: { profile_id: string | null; applied: boolean; error: string | null }
}

export interface CalibrationReference {
  id: string
  label: string
  revision?: string
  wavelengths_nm: number[]
  intensity: number[]
}

export interface CalibrationReferenceCatalog {
  revision: string
  objects: CalibrationReference[]
}

export interface CalibrationReferenceImportResult extends CalibrationReferenceCatalog {
  imported_ids: string[]
}

export interface CalibrationRegion {
  x_start: number
  y_start: number
  x_end: number
  y_end: number
}

export interface CalibrationGeometry {
  mode: string | null
  pixel_format: string
  binning: Binning
  roi: { offset_x: number; offset_y: number; width: number; height: number } | null
  exposure_us: number | null
  gain_db: number | null
}

export interface CalibrationMeasurement {
  measurement_id: string
  object_id: string
  label: string
  intensity: number[]
  region: CalibrationRegion
  frame_width: number
  frame_height: number
  bit_depth: number
  frame_count: number
  saturated_fraction: number
  settings: CalibrationGeometry
  sampled_at: string
  reference_revision: string
  object_reference_revision?: string
}

export interface RestoredCalibrationMeasurements {
  measurements: CalibrationMeasurement[]
  search_region: Pick<CalibrationRegion, 'y_start' | 'y_end'>
  minimum_nm: number
  maximum_nm: number
  channels: number
  direction: CalibrationDirectionChoice
  model: CalibrationModelChoice
  use_derivative: boolean
  use_peaks: boolean
}

export interface CalibrationFit {
  object_id: string
  measurement_id: string
  rmse: number
  correlation: number
  wavelengths_nm: number[]
  reference_normalized: number[]
  measured_normalized: number[]
  derivative_rmse?: number | null
  reference_derivative?: number[]
  measured_derivative?: number[]
  peak_matches?: { wavelength_nm: number; expected_row: number; measured_row: number | null; residual_rows: number | null }[]
}

export type CalibrationDirection = 'increasing' | 'decreasing'
export type CalibrationDirectionChoice = 'auto' | CalibrationDirection
export type CalibrationModelChoice = 'auto' | 'linear'

export interface CalibrationResult {
  result_id: string
  roi_y_start: number
  roi_y_end: number
  wavelengths_nm: number[]
  spectral_sampling_rows: number[]
  frame_width: number
  frame_height: number
  geometry: CalibrationGeometry
  method: string
  model?: 'linear' | 'nonlinear'
  requested_model?: CalibrationModelChoice
  use_derivative?: boolean
  derivative_rmse?: number | null
  use_peaks?: boolean
  peak_weight?: number
  peak_rmse?: number | null
  matched_peak_count?: number
  search_region?: Pick<CalibrationRegion, 'y_start' | 'y_end'> | null
  normalized_rmse: number
  estimated: boolean
  direction?: CalibrationDirection
  direction_source?: 'diffraction_orders' | 'spectrum_fit' | 'manual'
  direction_check?: {
    direction: CalibrationDirection
    zero_order_row: number
    selected_line_row: number
    mirror_line_row: number
  }
  warnings: string[]
  object_fits: CalibrationFit[]
}

export interface OutputSettings {
  directory: string
  recordings_dir: string
  hsi_dir: string
}

export interface CalibrationProfile {
  provenance?: { measurements?: CalibrationMeasurement[] }
  builtin?: boolean
  name: string
  display_name?: string
  version?: number
  result?: Pick<CalibrationResult, 'roi_y_start' | 'roi_y_end' | 'wavelengths_nm' | 'spectral_sampling_rows'
    | 'frame_width' | 'frame_height' | 'geometry' | 'method' | 'warnings'>
}

export interface DarkCurrentRequest {
  name: string
  mode: string | null
  exposure_min_us: number
  exposure_max_us: number
  exposure_points: number
  gain_min_db: number
  gain_max_db: number
  gain_points: number
  frame_count: number
  pixel_formats: Array<'mono8' | 'mono16'>
  binnings: Binning[]
  roi: Roi | null
}

export interface DarkCurrentPlan {
  configurations: number
  frames: number
  estimated_seconds: number
  estimated_bytes: number
  exposures_us: number[]
  gains_db: number[]
  warnings?: string[]
  mode?: string
  settle_frames?: number
}

export interface DarkCurrentJob {
  job_id: string
  request?: DarkCurrentRequest
  status: 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed'
  progress: number
  completed_configurations: number
  total_configurations: number
  elapsed_seconds: number
  remaining_seconds: number | null
  stage: string
  error: string | null
  profile_id: string | null
  warnings: string[]
  current_configuration: {
    mode?: string | null
    frame_rate?: number
    pixel_format?: string
    binning?: Binning
    roi?: Roi | null
    exposure_us?: number
    gain_db?: number
  } | null
}

export interface DarkCurrentProfile {
  id: string
  name: string
  created_at: string
  camera_serial: string | null
  camera_model: string | null
  configuration_count: number
  ranges: { exposure_us: [number, number]; gain_db: [number, number] }
  pixel_formats: string[]
  binnings: Binning[]
  frame_count: number
  mode: string | null
  bytes: number
  warnings: string[]
}

export interface NetworkStatus {
  available: boolean
  reason?: string | null
  managed: boolean
  mode: 'client' | 'hotspot' | 'unknown'
  active_uuid: string | null
  ssid: string | null
  addresses: string[]
  client_profiles: Array<{ uuid: string; name: string; ssid: string }>
  hotspot: { configured: boolean; ssid: string; url: string }
  client_urls: string[]
  hostname_url: string
  pending: { transaction_id: string; target_uuid: string; mode: 'client' | 'hotspot'; deadline: number; phase: string; remaining_seconds: number } | null
  message: string | null
}
