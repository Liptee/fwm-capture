import {
  Alert,
  Button,
  Card,
  CardContent,
  FormControl,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  Stack,
  Typography,
} from '@mui/material'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSpectralRows } from '../hooks/useSpectralRows'
import { api } from '../api/client'
import type { BuildJobStatus } from '../types/api'

export function BuildPage() {
  const navigate = useNavigate()
  const [sourcePath, setSourcePath] = useState('')
  const [darkPath, setDarkPath] = useState('')
  const [outputFormat, setOutputFormat] = useState<'tiff' | 'envi'>('tiff')
  const [profile, setProfile] = useState('default')
  const { rows: spectralRows, valid: spectralRowsValid } = useSpectralRows()
  const [job, setJob] = useState<BuildJobStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  const { data: files } = useQuery({
    queryKey: ['recording-files'],
    queryFn: api.listRecordingFiles,
  })

  const { data: calibration } = useQuery({
    queryKey: ['calibration'],
    queryFn: api.getCalibration,
  })

  const { data: jobStatus } = useQuery({
    queryKey: ['build-job', job?.job_id],
    queryFn: () => api.getBuildStatus(job!.job_id),
    enabled: !!job && !['completed', 'failed'].includes(job.status),
    refetchInterval: 1000,
  })

  useEffect(() => {
    if (jobStatus) setJob(jobStatus)
  }, [jobStatus])

  useEffect(() => {
    const first = files?.files?.[0]
    if (first && !sourcePath) setSourcePath(first.path)
  }, [files, sourcePath])

  const startBuild = useMutation({
    mutationFn: () =>
      api.startBuild({
        source_path: sourcePath,
        calibration_profile: profile,
        output_format: outputFormat,
        dark_current_path: darkPath || null,
        roi_y_start: spectralRows.start,
        roi_y_end: spectralRows.end,
      }),
    onSuccess: (data) => {
      setError(null)
      setJob({ job_id: data.job_id, status: data.status, progress: 0 })
    },
    onError: (err: Error) => setError(err.message),
  })

  const openResult = useMutation({
    mutationFn: () => api.getBuildResult(job!.job_id),
    onSuccess: (result) => navigate(`/viewer?hsi=${encodeURIComponent(result.hsi_id)}`),
    onError: (err: Error) => setError(err.message),
  })

  const running = job && ['queued', 'running'].includes(job.status)

  return (
    <Stack spacing={3}>
      <Typography variant="h5">Сборка HSI</Typography>
      {error && <Alert severity="error">{error}</Alert>}

      <Card>
        <CardContent>
          <Stack spacing={2}>
            <FormControl fullWidth>
              <InputLabel>Источник (запись)</InputLabel>
              <Select
                value={sourcePath}
                label="Источник (запись)"
                onChange={(e) => setSourcePath(e.target.value)}
              >
                {(files?.files ?? []).map((f) => (
                  <MenuItem key={f.path} value={f.path}>
                    {f.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <FormControl fullWidth>
              <InputLabel>Тёмный ток (необязательно)</InputLabel>
              <Select
                value={darkPath}
                label="Тёмный ток (необязательно)"
                onChange={(e) => setDarkPath(e.target.value)}
              >
                <MenuItem value="">
                  <em>Без вычитания</em>
                </MenuItem>
                {(files?.files ?? [])
                  .filter((f) => f.path !== sourcePath)
                  .map((f) => (
                    <MenuItem key={f.path} value={f.path}>
                      {f.name}
                    </MenuItem>
                  ))}
              </Select>
            </FormControl>

            <FormControl fullWidth>
              <InputLabel>Калибровка</InputLabel>
              <Select value={profile} label="Калибровка" onChange={(e) => setProfile(e.target.value)}>
                {(calibration?.profiles ?? [{ name: 'default' }]).map((p) => (
                  <MenuItem key={p.name} value={p.name}>
                    {p.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <Typography variant="subtitle2">Спектральная область Y: {spectralRows.start}–{spectralRows.end}</Typography>
            <Typography variant="caption" color="text.secondary">
              Каналов: {Math.max(0, spectralRows.end - spectralRows.start)}. Настраивается под Preview на вкладке «Съёмка».
            </Typography>

            <Typography variant="caption" color="text.secondary">
              Имя итогового файла совпадает с именем источника.
            </Typography>

            <FormControl fullWidth>
              <InputLabel>Формат куба</InputLabel>
              <Select
                value={outputFormat}
                label="Формат куба"
                onChange={(e) => setOutputFormat(e.target.value as 'tiff' | 'envi')}
              >
                <MenuItem value="tiff">TIFF (.tiff)</MenuItem>
                <MenuItem value="envi">ENVI (.dat + .hdr)</MenuItem>
              </Select>
            </FormControl>

            <Button
              variant="contained"
              onClick={() => startBuild.mutate()}
              disabled={!sourcePath || !spectralRowsValid || !!running || startBuild.isPending}
            >
              Build
            </Button>
          </Stack>
        </CardContent>
      </Card>

      {job && (
        <Card>
          <CardContent>
            <Typography variant="subtitle1" gutterBottom>
              Задача {job.job_id} — {job.status}
            </Typography>
            <LinearProgress
              variant="determinate"
              value={Math.round(job.progress * 100)}
              sx={{ mb: 1 }}
            />
            <Typography color="text.secondary">
              {Math.round(job.progress * 100)}% {job.stage ? `— ${job.stage}` : ''}{' '}
              {job.message ?? ''}
            </Typography>
            {job.error && <Alert severity="error" sx={{ mt: 2 }}>{job.error}</Alert>}
            {job.status === 'completed' && (
              <Button sx={{ mt: 2 }} variant="outlined" onClick={() => openResult.mutate()}>
                Открыть в просмотре
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </Stack>
  )
}
