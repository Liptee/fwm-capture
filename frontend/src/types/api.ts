export interface CameraStatus {
  connected: boolean
  model: string | null
  serial: string | null
  vendor: string | null
  usb_speed: string | null
  preview_active: boolean
  recording_active: boolean
  error: string | null
}

export interface SliderDevice {
  identifier: string
  name: string
  local_name: string | null
  rssi: number | null
  device_id: string
}

export interface SliderStatus {
  connected: boolean
  identifier: string | null
  name: string | null
  model: string | null
  firmware: string | null
  manufacturer: string | null
  device_id: string | null
  battery_percent: number | null
  low_battery: boolean
  status_ready: boolean
  coordinate: number | null
  velocity: number | null
  point_a: number | null
  point_b: number | null
  points_ready: boolean
  jogging: boolean
  status_warning: string | null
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

export interface RecordingStatus {
  recording_id: string
  status: string
  elapsed_s: number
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
