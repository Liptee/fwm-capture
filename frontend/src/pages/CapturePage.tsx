import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  FormControl,
  FormControlLabel,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { BINNING_OPTIONS, DEFAULT_CAPTURE_MODE, DEFAULT_PIXEL_FORMAT, DEFAULT_ROI, PIXEL_FORMAT_OPTIONS, RECORDING_FPS_MODES } from '../constants/capture'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { PreviewRange } from '../components/PreviewRange'
import { useSpectralRows, validSpectralRows } from '../hooks/useSpectralRows'
import { usePreviewStream } from '../hooks/usePreviewStream'
import { api } from '../api/client'
import type { Binning, RecordingStatus, Roi } from '../types/api'

export function CapturePage() {
  const queryClient = useQueryClient()
  const { rows: spectralRows, setRows: setSpectralRows, valid: spectralRowsValid } = useSpectralRows()
  const debouncedSpectralRows = useDebouncedValue(spectralRows, 350)
  const measurementRows = validSpectralRows(debouncedSpectralRows) ? debouncedSpectralRows : undefined
  const [mode, setMode] = useState<(typeof RECORDING_FPS_MODES)[number]['id']>(DEFAULT_CAPTURE_MODE)
  const [exposure, setExposure] = useState(15000)
  const [gain, setGain] = useState(20)
  const [pixelFormat, setPixelFormat] = useState<(typeof PIXEL_FORMAT_OPTIONS)[number]['id']>(DEFAULT_PIXEL_FORMAT)
  const [outputName, setOutputName] = useState('scan_001')
  const [unlimited, setUnlimited] = useState(false)
  const [maxDuration, setMaxDuration] = useState(20)
  const [binningId, setBinningId] = useState<(typeof BINNING_OPTIONS)[number]['id']>('2x2')
  const [useRoi, setUseRoi] = useState(false)
  const [roiX, setRoiX] = useState(DEFAULT_ROI.x)
  const [roiY, setRoiY] = useState(DEFAULT_ROI.y)
  const [roiWidth, setRoiWidth] = useState(DEFAULT_ROI.width)
  const [roiHeight, setRoiHeight] = useState(DEFAULT_ROI.height)
  const [active, setActive] = useState<RecordingStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  const { data: status } = useQuery({
    queryKey: ['camera-status'],
    queryFn: api.getCameraStatus,
    refetchInterval: 2000,
  })

  const binning: Binning = useMemo(() => {
    const option = BINNING_OPTIONS.find((item) => item.id === binningId) ?? BINNING_OPTIONS[0]
    return { horizontal: option.horizontal, vertical: option.vertical }
  }, [binningId])

  const roiDraft: Roi | null = useMemo(
    () => (useRoi ? { x: roiX, y: roiY, width: roiWidth, height: roiHeight } : null),
    [useRoi, roiX, roiY, roiWidth, roiHeight],
  )
  const debouncedExposure = useDebouncedValue(exposure, 350)
  const debouncedRoi = useDebouncedValue(roiDraft, 350)
  const previewRoi = useRoi ? debouncedRoi : null

  const { data: recordingStatus } = useQuery({
    queryKey: ['recording', active?.recording_id],
    queryFn: () => api.getRecording(active!.recording_id),
    enabled: !!active && ['recording', 'processing'].includes(active.status),
    refetchInterval: 250,
  })

  useEffect(() => {
    if (recordingStatus) {
      setActive(recordingStatus)
      if (!['recording', 'processing'].includes(recordingStatus.status)) {
        queryClient.invalidateQueries({ queryKey: ['recordings'] })
      }
    }
  }, [recordingStatus, queryClient])

  const liveStatus = recordingStatus ?? active
  const frameCount = liveStatus?.frame_count ?? 0
  const elapsedS = liveStatus?.elapsed_s ?? 0
  const recordingFps = elapsedS > 0 ? frameCount / elapsedS : 0
  const isRecording = liveStatus?.status === 'recording'
  const isProcessing = liveStatus?.status === 'processing'
  const isBusy = isRecording || isProcessing
  const previewEnabled = !!status?.connected && !isBusy

  const debouncedGain = useDebouncedValue(gain, 350)

  const { imgRef: previewRef, error: previewError, statistics: previewStatistics } = usePreviewStream(previewEnabled, {
    mode,
    pixelFormat,
    exposureUs: debouncedExposure,
    gainDb: debouncedGain,
    binning,
    roi: previewRoi,
    statisticsYStart: measurementRows?.start,
    statisticsYEnd: measurementRows?.end,
  })

  const start = useMutation({
    mutationFn: () =>
      api.startRecording({
        exposure_us: exposure,
        gain_db: gain,
        pixel_format: pixelFormat,
        mode,
        binning,
        roi: roiDraft ?? undefined,
        max_duration_s: unlimited ? null : maxDuration,
        output_name: outputName,
        calibration_profile: 'default',
        frame_orientation: 'h',
      }),
    onSuccess: (data) => {
      setError(null)
      setActive(data)
    },
    onError: (err: Error) => setError(err.message),
  })

  const stop = useMutation({
    mutationFn: () => api.stopRecording(active!.recording_id),
    onSuccess: (data) => setActive(data),
    onError: (err: Error) => setError(err.message),
  })

  if (!status?.connected) {
    return <Alert severity="info">Сначала подключите камеру на вкладке «Подключение».</Alert>
  }

  return (
    <Stack spacing={3}>
      <Typography variant="h5">Сканирующая съёмка</Typography>
      {error && <Alert severity="error">{error}</Alert>}

      <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', md: 'row' } }}>
        <Box sx={{ flex: 7, minWidth: 0 }}>
          <Card>
            <CardContent>
              <Stack spacing={2}>
                <TextField
                  label="Exposure (µs)"
                  type="number"
                  value={exposure}
                  onChange={(e) => setExposure(Number(e.target.value))}
                  disabled={isBusy}
                />
                <TextField
                  label="Gain (dB)"
                  type="number"
                  value={gain}
                  onChange={(e) => setGain(Number(e.target.value))}
                  disabled={isBusy}
                />

                <FormControl fullWidth>
                  <InputLabel>Глубина цвета</InputLabel>
                  <Select
                    value={pixelFormat}
                    label="Глубина цвета"
                    onChange={(e) => setPixelFormat(e.target.value as (typeof PIXEL_FORMAT_OPTIONS)[number]['id'])}
                    disabled={isBusy}
                  >
                    {PIXEL_FORMAT_OPTIONS.map((option) => (
                      <MenuItem key={option.id} value={option.id}>
                        {option.label}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>

                <FormControl fullWidth>
                  <InputLabel>Частота кадров</InputLabel>
                  <Select
                    value={mode}
                    label="Частота кадров"
                    onChange={(e) => setMode(e.target.value as (typeof RECORDING_FPS_MODES)[number]['id'])}
                    disabled={isBusy}
                  >
                    {RECORDING_FPS_MODES.map((option) => (
                      <MenuItem key={option.id} value={option.id}>
                        2048×1536 @ {option.label}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>

                <TextField
                  label="Имя файла"
                  value={outputName}
                  onChange={(e) => setOutputName(e.target.value)}
                  disabled={isBusy}
                />

                <Typography variant="subtitle2">Биннинг</Typography>
                <FormControl fullWidth>
                  <InputLabel>Биннинг сенсора</InputLabel>
                  <Select
                    value={binningId}
                    label="Биннинг сенсора"
                    onChange={(e) => setBinningId(e.target.value as (typeof BINNING_OPTIONS)[number]['id'])}
                    disabled={isBusy}
                  >
                    {BINNING_OPTIONS.map((option) => (
                      <MenuItem key={option.id} value={option.id}>
                        {option.label}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>

                <Typography variant="subtitle2">ROI (область сенсора)</Typography>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={useRoi}
                      onChange={(e) => setUseRoi(e.target.checked)}
                      disabled={isBusy}
                    />
                  }
                  label="Использовать ROI"
                />
                {useRoi && (
                  <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                    <TextField label="X" type="number" value={roiX} onChange={(e) => setRoiX(Number(e.target.value))} disabled={isBusy} />
                    <TextField label="Y" type="number" value={roiY} onChange={(e) => setRoiY(Number(e.target.value))} disabled={isBusy} />
                    <TextField label="Ширина" type="number" value={roiWidth} onChange={(e) => setRoiWidth(Number(e.target.value))} disabled={isBusy} />
                    <TextField label="Высота" type="number" value={roiHeight} onChange={(e) => setRoiHeight(Number(e.target.value))} disabled={isBusy} />
                  </Box>
                )}

                <FormControlLabel
                  control={<Checkbox checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} disabled={isBusy} />}
                  label="Без лимита по времени (только Stop)"
                />
                {!unlimited && (
                  <TextField label="Макс. длительность (с)" type="number" value={maxDuration} onChange={(e) => setMaxDuration(Number(e.target.value))} disabled={isBusy} />
                )}

                <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
                  <Button variant="contained" onClick={() => start.mutate()} disabled={isBusy || start.isPending}>
                    Start
                  </Button>
                  <Button variant="contained" color="warning" onClick={() => stop.mutate()} disabled={!isRecording || stop.isPending}>
                    Stop
                  </Button>
                  {isRecording && liveStatus && (
                    <Typography variant="body2" color="text.secondary" sx={{ ml: 1 }}>
                      {elapsedS.toFixed(1)} с · {frameCount} кадров
                      {recordingFps > 0 ? ` · ${recordingFps.toFixed(1)} fps` : ''}
                    </Typography>
                  )}
                  {isProcessing && (
                    <Typography variant="body2" color="text.secondary" sx={{ ml: 1 }}>
                      Обработка записи… ({frameCount} кадров)
                    </Typography>
                  )}
                </Stack>
              </Stack>
            </CardContent>
          </Card>
        </Box>

        <Box sx={{ flex: 5, minWidth: 0 }}>
          <Card sx={{ height: '100%' }}>
            <CardContent>
              <Typography variant="subtitle1" gutterBottom>
                Превью
              </Typography>
              {previewError && <Alert severity="warning" sx={{ mb: 1 }}>{previewError}</Alert>}
              <Box
                sx={{
                  bgcolor: '#000',
                  borderRadius: 2,
                  width: '100%',
                  overflow: 'hidden',
                  lineHeight: 0,
                  position: 'relative',
                }}
              >
                {isBusy ? (
                  <Box sx={{ minHeight: 200, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Typography color="grey.500">
                      {isProcessing ? 'Обработка записи (извлечение PNG / конвертация)…' : 'Превью остановлено во время записи'}
                    </Typography>
                  </Box>
                ) : (
                  <img
                    ref={previewRef}
                    alt="preview"
                    style={{ width: '100%', height: 'auto', display: 'block', verticalAlign: 'top' }}
                  />
                )}
                {!isBusy && previewStatistics?.frame_height && measurementRows && spectralRowsValid
                  && measurementRows.end <= previewStatistics.frame_height && (
                  <Box aria-label="Область спектральных измерений" sx={{
                    position: 'absolute', left: 0, right: 0,
                    top: `${measurementRows.start / previewStatistics.frame_height * 100}%`,
                    height: `${(measurementRows.end - measurementRows.start) / previewStatistics.frame_height * 100}%`,
                    borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'info.main',
                    bgcolor: 'rgba(41, 182, 246, 0.12)', pointerEvents: 'none',
                  }} />
                )}
              </Box>
              <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>Спектральная область</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                <TextField label="Y начало" type="number" value={spectralRows.start} disabled={isBusy}
                  onChange={(e) => setSpectralRows({ ...spectralRows, start: Number(e.target.value) })} />
                <TextField label="Y конец" type="number" value={spectralRows.end} disabled={isBusy}
                  onChange={(e) => setSpectralRows({ ...spectralRows, end: Number(e.target.value) })} />
              </Box>
              {!spectralRowsValid && <Alert severity="warning">Требуется 0 ≤ Y начало &lt; Y конец.</Alert>}
              <PreviewRange statistics={spectralRowsValid ? previewStatistics : null} bitDepth={pixelFormat === 'mono16' ? 16 : 8} />
            </CardContent>
          </Card>
        </Box>
      </Box>

      {liveStatus && (
        <Card>
          <CardContent>
            <Typography variant="subtitle1" gutterBottom>
              Статус: {liveStatus.status}
            </Typography>
            {isRecording && <LinearProgress sx={{ mb: 2 }} />}
            <Box sx={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: 1 }}>
              <Typography color="text.secondary">Прошло</Typography>
              <Typography>{elapsedS.toFixed(1)} с</Typography>
              <Typography color="text.secondary">Кадров</Typography>
              <Typography>{frameCount}</Typography>
              {isRecording && (
                <>
                  <Typography color="text.secondary">FPS</Typography>
                  <Typography>{recordingFps > 0 ? recordingFps.toFixed(1) : '—'}</Typography>
                </>
              )}
              {liveStatus.file_path && (
                <>
                  <Typography color="text.secondary">Файл</Typography>
                  <Typography sx={{ wordBreak: 'break-all' }}>{liveStatus.file_path}</Typography>
                </>
              )}
              {liveStatus.metadata_path && (
                <>
                  <Typography color="text.secondary">Метаданные</Typography>
                  <Typography sx={{ wordBreak: 'break-all' }}>{liveStatus.metadata_path}</Typography>
                </>
              )}
              {liveStatus.error && (
                <>
                  <Typography color="error">Ошибка</Typography>
                  <Typography color="error">{liveStatus.error}</Typography>
                </>
              )}
            </Box>
          </CardContent>
        </Card>
      )}
    </Stack>
  )
}
