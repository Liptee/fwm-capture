export interface CameraStatus {
  connected: boolean
  model: string | null
  serial: string | null
  vendor: string | null
  usb_speed: string | null
  preview_active: boolean
  recording_active: boolean
  dark_current_active?: boolean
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

export interface RecordingConfig {
  exposure_us: number
  pixel_format: string
  recording_format?: 'raw' | 'avi'
  gain_db?: number | null
  mode?: string | null
  binning?: Binning
  roi?: Roi | null
  max_duration_s?: number | null
  output_name?: string | null
  calibration_profile?: string
  frame_orientation?: string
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
  actual_format?: 'raw' | 'avi' | 'png' | null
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

export interface CalibrationProfile {
  name: string
  display_name?: string
  version?: number
  result?: CalibrationResult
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
