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
import { Link as RouterLink, useNavigate } from 'react-router-dom'
import { calibrationDirectionCaption, useCalibrationProfile } from '../hooks/useCalibrationProfile'
import { useSpectralRows } from '../hooks/useSpectralRows'
import { useSessionState } from '../hooks/useSessionState'
import { api } from '../api/client'
import type { BuildJobStatus } from '../types/api'

export function BuildPage() {
  const navigate = useNavigate()
  const [sourcePath, setSourcePath] = useSessionState('build', 'sourcePath', '')
  const [darkPath, setDarkPath] = useSessionState('build', 'darkPath', '')
  const [darkMode, setDarkMode] = useSessionState<'none' | 'profile' | 'file'>('build', 'darkMode', 'none')
  const [darkProfileId, setDarkProfileId] = useSessionState('build', 'darkProfileId', '')
  const [outputFormat, setOutputFormat] = useSessionState<'tiff' | 'envi'>('build', 'outputFormat', 'tiff')
  const { profile: storedProfile, setProfile } = useCalibrationProfile('recorded')
  const profile = storedProfile === 'auto' ? 'recorded' : storedProfile
  const { rows: manualRows, valid: spectralRowsValid } = useSpectralRows()
  const [job, setJob] = useSessionState<BuildJobStatus | null>('build', 'job', null)
  const [error, setError] = useState<string | null>(null)

  const { data: files } = useQuery({
    queryKey: ['recording-files'],
    queryFn: api.listRecordingFiles,
  })

  const { data: calibration, error: calibrationError } = useQuery({
    queryKey: ['calibration'],
    queryFn: api.getCalibration,
  })

  const darkProfiles = useQuery({ queryKey: ['dark-current-profiles'], queryFn: api.listDarkCurrentProfiles })
  const selectedDarkProfile = darkProfiles.data?.profiles.find((item) => item.id === darkProfileId)
  const darkUnavailable = darkMode === 'profile' && (!selectedDarkProfile || !!darkProfiles.error)

  useEffect(() => {
    if (darkProfiles.isSuccess && darkProfileId && !darkProfiles.data.profiles.some((item) => item.id === darkProfileId)) {
      setDarkProfileId(''); setDarkMode('none')
      setError('Выбранный профиль тёмного тока удалён. Коррекция отключена; при необходимости выберите другой профиль.')
    }
  }, [darkProfiles.isSuccess, darkProfiles.data, darkProfileId, setDarkProfileId, setDarkMode])

  const selectedProfile = calibration?.profiles.find((item) => item.name === profile)
  const selected = selectedProfile?.result
  const profileUnavailable = profile !== 'recorded' && profile !== 'default' && !selectedProfile
  const spectralRows = selected ? { start: selected.roi_y_start, end: selected.roi_y_end } : manualRows

  const { data: jobStatus } = useQuery({
    queryKey: ['build-job', job?.job_id],
    queryFn: () => api.getBuildStatus(job!.job_id),
    enabled: !!job && !['completed', 'failed'].includes(job.status),
    refetchInterval: 1000,
  })

  useEffect(() => {
    if (calibration && profileUnavailable) {
      setProfile('recorded')
      setError('Выбранный профиль недоступен. Выбрана сетка из записи.')
    }
  }, [calibration, profileUnavailable, setProfile])

  useEffect(() => {
    if (jobStatus) setJob(jobStatus)
  }, [jobStatus, setJob])

  useEffect(() => {
    const first = files?.files?.[0]
    if (first && !sourcePath) setSourcePath(first.path)
  }, [files, sourcePath, setSourcePath])

  const startBuild = useMutation({
    mutationFn: () =>
      api.startBuild({
        source_path: sourcePath,
        calibration_profile: profile,
        output_format: outputFormat,
        dark_current_path: darkMode === 'file' ? darkPath || null : null,
        dark_current_profile: darkMode === 'profile' ? darkProfileId || null : null,
        ...(profile === 'default' ? { roi_y_start: spectralRows.start, roi_y_end: spectralRows.end } : {}),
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
      {calibrationError && <Alert severity="error">{(calibrationError as Error).message}</Alert>}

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
              <InputLabel id="dark-correction-label">Коррекция тёмного тока</InputLabel>
              <Select labelId="dark-correction-label" value={darkMode} label="Коррекция тёмного тока" disabled={!!running || startBuild.isPending}
                onChange={(event) => setDarkMode(event.target.value as 'none' | 'profile' | 'file')}>
                <MenuItem value="none">Без коррекции</MenuItem>
                <MenuItem value="profile">Сохранённый профиль</MenuItem>
                <MenuItem value="file">Отдельный файл</MenuItem>
              </Select>
            </FormControl>
            {darkMode === 'profile' && <>
              <FormControl fullWidth><InputLabel id="dark-profile-label">Профиль тёмного тока</InputLabel>
                <Select labelId="dark-profile-label" value={selectedDarkProfile ? darkProfileId : ''} label="Профиль тёмного тока" disabled={!!running || startBuild.isPending || darkProfiles.isPending}
                  onChange={(event) => setDarkProfileId(event.target.value)}>
                  {(darkProfiles.data?.profiles ?? []).map((item) => <MenuItem key={item.id} value={item.id}>{item.name}{item.mode ? ` · ${item.mode.replace('x', '×').replace('@', ' · ')} кадров/с` : ''}</MenuItem>)}
                </Select></FormControl>
              {darkProfiles.error && <Alert severity="error">{(darkProfiles.error as Error).message}</Alert>}
              {darkProfiles.data?.profiles.length === 0 && <Alert severity="info">Пока нет профилей. Снимите первый на вкладке «Темновые токи».</Alert>}
              {selectedDarkProfile && <Typography variant="caption" color="text.secondary">Режим: {selectedDarkProfile.mode ? `${selectedDarkProfile.mode.replace('x', '×').replace('@', ' · ')} кадров/с · ` : 'не указан · '}{selectedDarkProfile.ranges.exposure_us[0]}–{selectedDarkProfile.ranges.exposure_us[1]} мкс · {selectedDarkProfile.ranges.gain_db[0]}–{selectedDarkProfile.ranges.gain_db[1]} дБ · {selectedDarkProfile.configuration_count} конфигураций.</Typography>}
              {selectedDarkProfile?.warnings.map((warning) => <Alert key={warning} severity="warning">{warning}</Alert>)}
              <Typography variant="caption" color="text.secondary">Программа подбирает темновой сигнал по экспозиции и усилению записи. Камера, режим, глубина, биннинг и ROI должны совпадать; параметры — входить в диапазон профиля.</Typography>
              <Button component={RouterLink} to="/dark-current" size="small">Управление профилями тёмного тока</Button>
            </>}
            {darkMode === 'file' && <FormControl fullWidth>
              <InputLabel id="dark-file-label">Файл тёмного тока</InputLabel>
              <Select labelId="dark-file-label" value={darkPath} label="Файл тёмного тока" disabled={!!running || startBuild.isPending}
                onChange={(event) => setDarkPath(event.target.value)}>
                {(files?.files ?? []).filter((file) => file.path !== sourcePath).map((file) => <MenuItem key={file.path} value={file.path}>{file.name}</MenuItem>)}
              </Select>
            </FormControl>}
            {darkMode === 'file' && (!darkPath || darkPath === sourcePath) && <Typography variant="caption" color="text.secondary">Выберите отдельную запись с закрытым объективом.</Typography>}

            <FormControl fullWidth>
              <InputLabel>Калибровка</InputLabel>
              <Select value={profile === 'recorded' || profile === 'default' || selectedProfile ? profile : ''} label="Калибровка" onChange={(e) => setProfile(e.target.value)}>
                <MenuItem value="recorded">Из записи (сохранённая при съёмке сетка)</MenuItem>
                {(calibration?.profiles ?? [{ name: 'default' }]).map((p) => (
                  <MenuItem key={p.name} value={p.name}>
                    {p.name === 'default' ? p.display_name ? `${p.display_name} · ручная область` : 'Ручная спектральная область' : p.display_name ?? p.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            {profile === 'recorded' ? <Typography variant="body2" color="text.secondary">Сборка использует область Y и сетку длин волн из метаданных выбранной записи.</Typography> : <>
              <Typography variant="subtitle2">Спектральная область Y: {spectralRows.start}–{spectralRows.end}</Typography>
              <Typography variant="caption" color="text.secondary">Каналов: {selected?.wavelengths_nm.length ?? Math.max(0, spectralRows.end - spectralRows.start)}.
                {selected ? ` Диапазон ${selected.wavelengths_nm[0].toFixed(1)}–${selected.wavelengths_nm.at(-1)!.toFixed(1)} нм. Геометрия записи должна совпадать с профилем.` : ' Настраивается под Preview на вкладке «Съёмка».'}
              </Typography>
              {calibrationDirectionCaption(selected) && <Typography variant="caption" color="text.secondary">{calibrationDirectionCaption(selected)}</Typography>}</>}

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
              disabled={!sourcePath || darkUnavailable || (darkMode === 'file' && (!darkPath || darkPath === sourcePath)) || profileUnavailable || (profile === 'default' && !spectralRowsValid) || !!running || startBuild.isPending}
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
