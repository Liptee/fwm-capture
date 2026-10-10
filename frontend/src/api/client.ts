import type {
  CalibrationDirectionChoice,
  CalibrationModelChoice,
  CalibrationMeasurement,
  CalibrationProfile,
  CalibrationReferenceCatalog,
  CalibrationReferenceImportResult,
  CalibrationRegion,
  CalibrationResult,
  BuildJobStatus,
  BuildParams,
  Binning,
  CameraProperty,
  CameraStatus,
  CaptureMode,
  FileEntry,
  DarkCurrentRequest,
  DarkCurrentPlan,
  DarkCurrentJob,
  DarkCurrentProfile,
  HsiInfo,
  RecordingConfig,
  RecordingStatus,
  Roi,
} from '../types/api'

const API = '/api/v1'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  })
  if (!response.ok) {
    let detail = response.statusText
    try {
      const body = await response.json()
      detail = body.detail ?? detail
    } catch {
      /* ignore */
    }
    throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail))
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  getCameraStatus: () => request<CameraStatus>('/camera/status'),
  connectCamera: (serial?: string) =>
    request<CameraStatus>('/camera/connect', {
      method: 'POST',
      body: JSON.stringify(serial ? { serial } : {}),
    }),
  disconnectCamera: () =>
    request<{ connected: boolean }>('/camera/disconnect', { method: 'POST' }),
  getModes: () => request<{ modes: CaptureMode[] }>('/camera/modes'),
  getProperties: () => request<{ properties: CameraProperty[] }>('/camera/properties'),
  patchProperties: (properties: Record<string, number | string>) =>
    request<{ properties: CameraProperty[] }>('/camera/properties', {
      method: 'PATCH',
      body: JSON.stringify({ properties }),
    }),
  startPreview: (body?: {
    mode?: string
    pixel_format?: string
    max_fps?: number
    statistics_y_start?: number
    statistics_y_end?: number
    exposure_us?: number
    gain_db?: number | null
    binning?: Binning
    roi?: Roi
  }) =>
    request<{ preview_active: boolean }>('/camera/preview/start', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }),
  stopPreview: () =>
    request<{ preview_active: boolean }>('/camera/preview/stop', { method: 'POST' }),

  startRecording: (config: RecordingConfig) =>
    request<RecordingStatus>('/recording/start', {
      method: 'POST',
      body: JSON.stringify(config),
    }),
  stopRecording: (id: string) =>
    request<RecordingStatus>(`/recording/${id}/stop`, { method: 'POST' }),
  getRecording: (id: string) => request<RecordingStatus>(`/recording/${id}`),
  listRecordings: () =>
    request<{ recordings: Array<Record<string, string | null>> }>('/recording/'),

  getCalibration: () => request<{ profiles: CalibrationProfile[] }>('/hsi/calibration'),
  getCalibrationReferences: () => request<CalibrationReferenceCatalog>('/calibration/references'),
  renameCalibrationReference: (id: string, name: string) => request<CalibrationReferenceCatalog>(`/calibration/references?object_id=${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify({ name }),
  }),
  deleteCalibrationReference: (id: string) => request<CalibrationReferenceCatalog>(`/calibration/references?object_id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
  renameCalibrationProfile: (id: string, name: string) => request<CalibrationProfile>(`/calibration/profiles/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify({ name }),
  }),
  deleteCalibrationProfile: (id: string) => request<void>(`/calibration/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  importCalibrationReferences: (file: File) => request<CalibrationReferenceImportResult>(`/calibration/references/import?filename=${encodeURIComponent(file.name)}`, {
    method: 'POST', body: file,
  }),
  measureCalibration: (objectId: string, region: CalibrationRegion, expectedSettings: {
    mode: string; pixel_format: string; exposure_us: number; gain_db: number;
    binning: Binning; roi: Roi | null; frame_width: number; frame_height: number;
  }) =>
    request<CalibrationMeasurement>('/calibration/measurements', {
      method: 'POST', body: JSON.stringify({ object_id: objectId, region, frame_count: 8, expected_settings: expectedSettings }),
    }),
  removeCalibrationMeasurement: (id: string) => request<void>(`/calibration/measurements/${id}`, { method: 'DELETE' }),
  solveCalibration: (ids: string[], minimum: number, maximum: number, channels: number, direction: CalibrationDirectionChoice = 'auto', model: CalibrationModelChoice = 'auto', useDerivative = true) =>
    request<CalibrationResult>('/calibration/solve', {
      method: 'POST', body: JSON.stringify({ measurement_ids: ids, minimum_nm: minimum, maximum_nm: maximum, channels, direction, model, use_derivative: useDerivative }),
    }),
  saveCalibration: (name: string, resultId: string) => request<CalibrationProfile>('/calibration/profiles', {
    method: 'POST', body: JSON.stringify({ name, result_id: resultId }),
  }),
  planDarkCurrent: (body: DarkCurrentRequest) => request<DarkCurrentPlan>('/dark-current/plan', {
    method: 'POST', body: JSON.stringify(body),
  }),
  startDarkCurrent: (body: DarkCurrentRequest) => request<DarkCurrentJob>('/dark-current/jobs', {
    method: 'POST', body: JSON.stringify(body),
  }),
  getActiveDarkCurrent: () => request<{ job: DarkCurrentJob | null }>('/dark-current/jobs/active'),
  getDarkCurrentJob: (id: string) => request<DarkCurrentJob>(`/dark-current/jobs/${encodeURIComponent(id)}`),
  cancelDarkCurrent: (id: string) => request<DarkCurrentJob>(`/dark-current/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  listDarkCurrentProfiles: () => request<{ profiles: DarkCurrentProfile[] }>('/dark-current/profiles'),
  renameDarkCurrentProfile: (id: string, name: string) => request<DarkCurrentProfile>(`/dark-current/profiles/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify({ name }),
  }),
  deleteDarkCurrentProfile: (id: string) => request<void>(`/dark-current/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  startBuild: (params: BuildParams) =>
    request<{ job_id: string; status: string }>('/hsi/build', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  getBuildStatus: (jobId: string) => request<BuildJobStatus>(`/hsi/build/${jobId}`),
  getBuildResult: (jobId: string) => request<HsiInfo>(`/hsi/build/${jobId}/result`),

  listRecordingFiles: () => request<{ files: FileEntry[] }>('/files/recordings'),
  listHsiFiles: () => request<{ files: FileEntry[] }>('/files/hsi'),
  getHsiInfo: (hsiId: string) => request<HsiInfo>(`/hsi/${encodeURIComponent(hsiId)}/info`),
  hsiBandUrl: (hsiId: string, bandIndex: number) =>
    `${API}/hsi/${encodeURIComponent(hsiId)}/band/${bandIndex}`,
  fetchHsiRgb: async (
    hsiId: string,
    body: { mode: 'simplified' | 'bands'; r_band?: number; g_band?: number; b_band?: number },
  ) => {
    const response = await fetch(`${API}/hsi/${encodeURIComponent(hsiId)}/rgb`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      throw new Error('RGB synthesis failed')
    }
    return response.blob()
  },
  downloadUrl: (path: string) => `/api/v1/files/download?path=${encodeURIComponent(path)}`,
}

export function wsStreamUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
  const host = window.location.host
  return `${proto}://${host}/ws/stream`
}
