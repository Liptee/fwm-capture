import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link as RouterLink } from 'react-router-dom'
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Card, CardContent,
  Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  FormControl, FormControlLabel, InputLabel, LinearProgress, MenuItem, Select, Stack, TextField, Typography,
} from '@mui/material'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import { api } from '../api/client'
import { BINNING_OPTIONS, DEFAULT_CAPTURE_MODE } from '../constants/capture'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import type { DarkCurrentJob, DarkCurrentProfile, DarkCurrentRequest } from '../types/api'

const activeStatus = (job: DarkCurrentJob | null) => !!job && ['running', 'cancelling'].includes(job.status)
const statusLabels = { running: 'Сбор данных', cancelling: 'Завершаем текущую конфигурацию…', completed: 'Профиль сохранён', cancelled: 'Съёмка отменена', failed: 'Съёмка не завершена' }
const stageLabels: Record<string, string> = {
  preparing: 'Подготовка камеры', settling_and_averaging: 'Усреднение кадров', saving: 'Сохранение измерения',
  restoring: 'Восстановление настроек', finalizing: 'Проверка и сохранение профиля',
  completed: statusLabels.completed, cancelled: statusLabels.cancelled, failed: statusLabels.failed,
}
function duration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—'
  if (seconds < 60) return `${Math.ceil(seconds)} с`
  return `${Math.floor(seconds / 60)} мин ${Math.ceil(seconds % 60)} с`
}
function size(bytes: number): string {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} ГБ` : `${(bytes / 1024 ** 2).toFixed(1)} МБ`
}
// A cancelled/completed snapshot cannot be reopened by a late poll.
function advance(current: DarkCurrentJob, update: DarkCurrentJob): DarkCurrentJob {
  if (current.job_id !== update.job_id || !activeStatus(current)) return current
  if (current.status === 'cancelling' && update.status === 'running') return current
  if (update.completed_configurations < current.completed_configurations) return current
  return update
}
type Management = { action: 'rename' | 'delete'; profile: DarkCurrentProfile; name: string }

export function DarkCurrentPage() {
  const queryClient = useQueryClient()
  const [name, setName] = useState('Тёмный ток')
  const [mode, setMode] = useState(DEFAULT_CAPTURE_MODE as string)
  const [exposureMin, setExposureMin] = useState(1000)
  const [exposureMax, setExposureMax] = useState(60000)
  const [gainMin, setGainMin] = useState(0)
  const [gainMax, setGainMax] = useState(20)
  const [exposurePoints, setExposurePoints] = useState(9)
  const [gainPoints, setGainPoints] = useState(5)
  const [frameCount, setFrameCount] = useState(16)
  const [formats, setFormats] = useState<Array<'mono8' | 'mono16'>>(['mono8', 'mono16'])
  const [binningIds, setBinningIds] = useState<string[]>(['1x1', '2x2'])
  const [useRoi, setUseRoi] = useState(false)
  const [roi, setRoi] = useState({ x: 0, y: 0, width: 2048, height: 1536 })
  const [covered, setCovered] = useState(false)
  const [job, setJob] = useState<DarkCurrentJob | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [management, setManagement] = useState<Management | null>(null)
  const [managementError, setManagementError] = useState<string | null>(null)
  const edited = useRef(false)
  const seeded = useRef<string | null>(null)
  const recoveredJob = useRef<string | null>(null)
  const camera = useQuery({ queryKey: ['camera-status'], queryFn: api.getCameraStatus, refetchInterval: 2000 })
  const modes = useQuery({ queryKey: ['camera-modes', camera.data?.serial], queryFn: api.getModes, enabled: !!camera.data?.connected })
  const properties = useQuery({ queryKey: ['camera-properties', camera.data?.serial], queryFn: api.getProperties,
    enabled: !!camera.data?.connected && !camera.data.dark_current_active && !activeStatus(job) })
  const profiles = useQuery({ queryKey: ['dark-current-profiles'], queryFn: api.listDarkCurrentProfiles })
  const active = useQuery({ queryKey: ['dark-current-active'], queryFn: api.getActiveDarkCurrent, refetchInterval: 2000 })
  const poll = useQuery({ queryKey: ['dark-current-job', job?.job_id], queryFn: () => api.getDarkCurrentJob(job!.job_id),
    enabled: activeStatus(job), refetchInterval: 1000 })
  const busy = activeStatus(job) || !!camera.data?.dark_current_active
  const cameraBusy = busy || !!camera.data?.recording_active
  const exposureProperty = properties.data?.properties.find((item) => item.id === 'ExposureTime')
  const gainProperty = properties.data?.properties.find((item) => item.id === 'Gain')

  useEffect(() => {
    if (!properties.data || properties.isFetching || properties.error || !modes.data || !camera.data?.connected || cameraBusy) return
    const cameraId = camera.data.serial ?? camera.data.model ?? 'connected'
    if (seeded.current === cameraId) return
    seeded.current = cameraId
    if (edited.current) return
    const currentExposure = typeof exposureProperty?.value === 'number' ? exposureProperty.value : 15000
    const lower = Math.max(exposureProperty?.min ?? 1, currentExposure / 4)
    const upper = Math.max(lower, Math.min(exposureProperty?.max ?? currentExposure * 4, currentExposure * 4))
    setExposureMin(lower); setExposureMax(upper)
    setGainMin(Math.max(0, gainProperty?.min ?? 0)); setGainMax(Math.max(0, gainProperty?.max ?? 20))
    setMode(modes.data.modes.find((item) => item.id === DEFAULT_CAPTURE_MODE)?.id ?? modes.data.modes[0]?.id ?? '')
  }, [properties.data, properties.isFetching, properties.error, modes.data, camera.data, cameraBusy, exposureProperty, gainProperty])
  useEffect(() => {
    const candidate = active.data?.job
    if (!candidate) return
    setJob((current) => !current ? candidate : current.job_id === candidate.job_id ? advance(current, candidate)
      : activeStatus(current) ? current : candidate)
  }, [active.data])
  useEffect(() => {
    if (!poll.data || poll.data.job_id !== job?.job_id) return
    setJob((current) => current ? advance(current, poll.data!) : current)
  }, [poll.data, job?.job_id])
  useEffect(() => {
    if (!job?.request || recoveredJob.current === job.job_id) return
    // Preserve the immutable submitted settings across navigation/reload,
    // without letting subsequent polls replace edits for the next run.
    recoveredJob.current = job.job_id
    edited.current = true
    const snapshot = job.request
    setName(snapshot.name); setMode(snapshot.mode ?? '')
    setExposureMin(snapshot.exposure_min_us); setExposureMax(snapshot.exposure_max_us); setExposurePoints(snapshot.exposure_points)
    setGainMin(snapshot.gain_min_db); setGainMax(snapshot.gain_max_db); setGainPoints(snapshot.gain_points)
    setFrameCount(snapshot.frame_count); setFormats([...snapshot.pixel_formats])
    setBinningIds(snapshot.binnings.map((item) => `${item.horizontal}x${item.vertical}`))
    setUseRoi(!!snapshot.roi)
    if (snapshot.roi) setRoi({ ...snapshot.roi })
    setCovered(activeStatus(job))
  }, [job])
  useEffect(() => {
    if (!job || activeStatus(job)) return
    setCovered(false)
    queryClient.invalidateQueries({ queryKey: ['dark-current-profiles'] })
    queryClient.invalidateQueries({ queryKey: ['camera-status'] })
    queryClient.invalidateQueries({ queryKey: ['camera-properties'] })
    queryClient.setQueryData(['dark-current-active'], { job: null })
  }, [job, queryClient])

  const binningOptions = useMemo(() => {
    const options: Array<{ id: string; horizontal: number; vertical: number; label: string }> = [...BINNING_OPTIONS]
    for (const item of job?.request?.binnings ?? []) {
      const id = `${item.horizontal}x${item.vertical}`
      if (!options.some((option) => option.id === id)) options.push({ ...item, id, label: `${item.horizontal}×${item.vertical}` })
    }
    return options
  }, [job?.request])
  const request: DarkCurrentRequest = useMemo(() => ({ name: name.trim(), mode: mode || null,
    exposure_min_us: exposureMin, exposure_max_us: exposureMax, exposure_points: exposureMin === exposureMax ? 1 : exposurePoints,
    gain_min_db: gainMin, gain_max_db: gainMax, gain_points: gainMin === gainMax ? 1 : gainPoints,
    frame_count: frameCount, pixel_formats: formats,
    binnings: binningOptions.filter((item) => binningIds.includes(item.id)).map(({ horizontal, vertical }) => ({ horizontal, vertical })),
    roi: useRoi ? roi : null,
  }), [name, mode, exposureMin, exposureMax, exposurePoints, gainMin, gainMax, gainPoints, frameCount, formats, binningIds, binningOptions, useRoi, roi])
  const pointCountValid = (value: number, same: boolean) => Number.isInteger(value) && value >= (same ? 1 : 2) && value <= 65
  const valid = !!request.name && request.name.length <= 200 && Array.from(request.name).every((char) => char.charCodeAt(0) >= 32)
    && [exposureMin, exposureMax, gainMin, gainMax].every(Number.isFinite)
    && exposureMin > 0 && exposureMax >= exposureMin && gainMin >= 0 && gainMax >= gainMin
    && pointCountValid(request.exposure_points, exposureMin === exposureMax) && pointCountValid(request.gain_points, gainMin === gainMax)
    && Number.isInteger(frameCount) && frameCount >= 2 && frameCount <= 128 && formats.length > 0 && request.binnings.length > 0
    && request.exposure_points * request.gain_points * formats.length * request.binnings.length <= 2048
    && (!useRoi || Object.values(roi).every(Number.isInteger) && roi.x >= 0 && roi.y >= 0 && roi.width > 0 && roi.height > 0)
  const modeAvailable = !!modes.data?.modes.some((item) => item.id === mode)
  const signature = JSON.stringify(request)
  const debounced = useDebouncedValue(signature, 400)
  const plan = useQuery({ queryKey: ['dark-current-plan', signature], queryFn: () => api.planDarkCurrent(request),
    enabled: valid && !!camera.data?.connected && modeAvailable && !cameraBusy && signature === debounced, retry: false })
  const start = useMutation({
    onMutate: async () => {
      setError(null)
      await queryClient.cancelQueries({ queryKey: ['dark-current-active'] })
    },
    mutationFn: (snapshot: DarkCurrentRequest) => api.startDarkCurrent(snapshot),
    onSuccess: (data) => { setJob(data); queryClient.setQueryData(['dark-current-active'], { job: data }); queryClient.invalidateQueries({ queryKey: ['camera-status'] }) },
    onError: (err: Error) => { setError(err.message); queryClient.invalidateQueries({ queryKey: ['dark-current-active'] }) },
  })
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelDarkCurrent(id),
    onSuccess: async (data) => {
      await queryClient.cancelQueries({ queryKey: ['dark-current-job', data.job_id] })
      await queryClient.cancelQueries({ queryKey: ['dark-current-active'] })
      setJob((current) => current ? advance(current, data) : current)
    },
    onError: (err: Error) => setError(err.message),
  })
  const manage = useMutation({
    onMutate: async () => { setManagementError(null); await queryClient.cancelQueries({ queryKey: ['dark-current-profiles'] }) },
    mutationFn: async (snapshot: Management) => snapshot.action === 'rename'
      ? api.renameDarkCurrentProfile(snapshot.profile.id, snapshot.name.trim()) : (await api.deleteDarkCurrentProfile(snapshot.profile.id), null),
    onSuccess: async (renamed, snapshot) => {
      queryClient.setQueryData<{ profiles: DarkCurrentProfile[] }>(['dark-current-profiles'], (previous) => previous ? {
        profiles: previous.profiles.flatMap((item) => item.id !== snapshot.profile.id ? [item] : renamed ? [renamed] : []),
      } : previous)
      await queryClient.invalidateQueries({ queryKey: ['dark-current-profiles'] })
      setManagement(null)
    },
    onError: (err: Error) => setManagementError(err.message),
  })
  const disabled = cameraBusy || start.isPending
  const edit = () => { edited.current = true; setError(null) }
  const configuration = job?.current_configuration
  const stageLabel = activeStatus(job) && job ? stageLabels[job.stage] : undefined
  const ready = valid && covered && !!camera.data?.connected && modeAvailable && !disabled && !active.isPending && !active.error
    && !!plan.data && !plan.error && !plan.isFetching && signature === debounced
  const fields = [{ label: 'Экспозиция от, мкс', value: exposureMin, set: setExposureMin }, { label: 'Экспозиция до, мкс', value: exposureMax, set: setExposureMax },
    { label: 'Усиление от, дБ', value: gainMin, set: setGainMin }, { label: 'Усиление до, дБ', value: gainMax, set: setGainMax }]

  return <Stack spacing={3}>
    <Typography variant="h5">Темновые токи</Typography>
    <Typography color="text.secondary">Снимите закрытый сенсор при разных экспозициях и усилениях. Сохранённый профиль можно выбрать при сборке HSI.</Typography>
    <Typography variant="body2" color="text.secondary">Собирайте профиль после прогрева камеры. При заметном изменении температуры профиль стоит обновить.</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    {camera.error && <Alert severity="error">{(camera.error as Error).message}</Alert>}
    {!camera.data?.connected && <Alert severity="info">Для съёмки подключите камеру на вкладке «Подключение». Сохранённые профили доступны ниже.</Alert>}
    {camera.data?.recording_active && <Alert severity="info">Дождитесь завершения записи и её обработки.</Alert>}
    {active.error && <Alert severity="error" action={<Button color="inherit" onClick={() => active.refetch()}>Повторить</Button>}>Не удалось проверить активную съёмку: {(active.error as Error).message}</Alert>}
    {busy && !job && <Alert severity="info">Камера снимает тёмный ток. Восстанавливаем состояние задачи…</Alert>}
    {job && <Card><CardContent><Stack spacing={2} role="status">
      <Typography variant="h6">{statusLabels[job.status]}</Typography>
      <LinearProgress variant="determinate" value={Math.max(0, Math.min(100, job.progress * 100))} aria-label="Прогресс съёмки тёмного тока" />
      {stageLabel && <Typography color="text.secondary">{stageLabel}</Typography>}
      <Typography>{job.completed_configurations} / {job.total_configurations} конфигураций · {Math.round(job.progress * 100)}%</Typography>
      <Typography color="text.secondary">Прошло {duration(job.elapsed_seconds)}{activeStatus(job) ? ` · Осталось примерно ${duration(job.remaining_seconds)}` : ''}</Typography>
      {configuration && <Typography variant="body2">{configuration.exposure_us ?? '—'} мкс · {configuration.gain_db ?? '—'} дБ · {configuration.pixel_format === 'mono16' ? '16 бит' : configuration.pixel_format === 'mono8' ? '8 бит' : '—'}
        {configuration.binning ? ` · ${configuration.binning.horizontal}×${configuration.binning.vertical}` : ''}</Typography>}
      {poll.error && <Alert severity="warning">Статус временно недоступен. Съёмка продолжает выполняться; ожидаем повторное соединение.</Alert>}
      {job.error && <Alert severity="error">{job.error}</Alert>}
      {job.warnings.map((warning) => <Alert key={warning} severity="warning">{warning}</Alert>)}
      {job.status === 'cancelled' && <Typography color="text.secondary">Незавершённый профиль не сохранён.</Typography>}
      {job.status === 'completed' && <Button component={RouterLink} to="/build" variant="outlined">Выбрать профиль при сборке HSI</Button>}
      {activeStatus(job) && <Button color="warning" variant="outlined" disabled={job.status === 'cancelling' || cancel.isPending} onClick={() => cancel.mutate(job.job_id)}>
        {job.status === 'cancelling' ? 'Отмена запрошена' : 'Отменить съёмку'}</Button>}
    </Stack></CardContent></Card>}
    <Card><CardContent><Stack spacing={2}>
      <Typography variant="h6">Новый профиль</Typography>
      <TextField label="Название профиля" value={name} disabled={disabled} onChange={(event) => { edit(); setName(event.target.value) }} slotProps={{ htmlInput: { maxLength: 200 } }} />
      <FormControl fullWidth><InputLabel id="dark-current-mode-label">Режим камеры</InputLabel>
        <Select labelId="dark-current-mode-label" label="Режим камеры" value={modes.data?.modes.some((item) => item.id === mode) ? mode : ''} disabled={disabled || !camera.data?.connected}
          onChange={(event) => { edit(); setMode(event.target.value) }}>
          {(modes.data?.modes ?? []).map((item) => <MenuItem key={item.id} value={item.id}>{item.width}×{item.height} · {item.fps} кадров/с</MenuItem>)}
        </Select></FormControl>
      {modes.error && <Alert severity="error">{(modes.error as Error).message}</Alert>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
        {fields.map(({ label, value, set }) => <TextField key={label} label={label} type="number" value={value} disabled={disabled}
          onChange={(event) => { edit(); set(Number(event.target.value)) }} />)}
      </Box>
      {exposureProperty && <Typography variant="caption" color="text.secondary">Камера: экспозиция {exposureProperty.min ?? '—'}–{exposureProperty.max ?? '—'} мкс; усиление {gainProperty?.min ?? '—'}–{gainProperty?.max ?? '—'} дБ.</Typography>}
      {properties.error && <Alert severity="warning">Не удалось получить ограничения камеры. Проверьте диапазоны вручную.</Alert>}
      <Typography variant="body2" color="text.secondary">{request.exposure_points} экспозиций × {request.gain_points} усилений · {formats.map((format) => format === 'mono16' ? '16 бит' : '8 бит').join(', ') || 'выберите глубину'} · биннинг {binningIds.join(', ') || 'не выбран'} · {frameCount} кадров на точку.</Typography>
      <Accordion disableGutters><AccordionSummary expandIcon={<ExpandMoreIcon />}>Дополнительные настройки</AccordionSummary>
        <AccordionDetails><Stack spacing={2}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, gap: 2 }}>
            <TextField label="Точек экспозиции" type="number" value={request.exposure_points} disabled={disabled || exposureMin === exposureMax}
              onChange={(event) => { edit(); setExposurePoints(Number(event.target.value)) }} helperText="2–65; одна при равных границах" />
            <TextField label="Точек усиления" type="number" value={request.gain_points} disabled={disabled || gainMin === gainMax}
              onChange={(event) => { edit(); setGainPoints(Number(event.target.value)) }} helperText="2–65; одна при равных границах" />
            <TextField label="Кадров на точку" type="number" value={frameCount} disabled={disabled} onChange={(event) => { edit(); setFrameCount(Number(event.target.value)) }} helperText="2–128; усредняются в профиль" />
          </Box>
          <Box component="fieldset" sx={{ m: 0, border: 0, p: 0 }}><Typography component="legend" variant="subtitle2">Глубина сигнала</Typography>
            {(['mono8', 'mono16'] as const).map((format) => <FormControlLabel key={format} label={format === 'mono8' ? '8 бит' : '16 бит'} control={<Checkbox checked={formats.includes(format)} disabled={disabled}
              onChange={(event) => { edit(); setFormats((current) => event.target.checked ? [...current, format] : current.filter((item) => item !== format)) }} />} />)}</Box>
          <Box component="fieldset" sx={{ m: 0, border: 0, p: 0 }}><Typography component="legend" variant="subtitle2">Биннинг сенсора</Typography>
            {binningOptions.map((option) => <FormControlLabel key={option.id} label={option.label} control={<Checkbox checked={binningIds.includes(option.id)} disabled={disabled}
              onChange={(event) => { edit(); setBinningIds((current) => event.target.checked ? [...current, option.id] : current.filter((item) => item !== option.id)) }} />} />)}</Box>
          <FormControlLabel label="Ограничить область сенсора (ROI)" control={<Checkbox checked={useRoi} disabled={disabled} onChange={(event) => { edit(); setUseRoi(event.target.checked) }} />} />
          {!useRoi && <Typography variant="caption" color="text.secondary">Весь кадр: профиль подходит для съёмки полной области сенсора.</Typography>}
          {useRoi && <><Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' }, gap: 1 }}>
            {([['x', 'X'], ['y', 'Y'], ['width', 'Ширина'], ['height', 'Высота']] as const).map(([key, label]) => <TextField key={key} label={label} type="number" value={roi[key]} disabled={disabled}
              onChange={(event) => { edit(); setRoi((current) => ({ ...current, [key]: Number(event.target.value) })) }} />)}
          </Box><Typography variant="caption" color="text.secondary">Координаты полного сенсора. ROI при рабочей съёмке должен совпадать.</Typography></>}
        </Stack></AccordionDetails>
      </Accordion>
      {!valid && <Alert severity="warning">Проверьте диапазоны, число точек и кадров. Выберите хотя бы одну глубину и биннинг; не более 2048 конфигураций.</Alert>}
      {valid && !cameraBusy && camera.data?.connected && (plan.isFetching || signature !== debounced) && <Typography color="text.secondary">Оцениваем съёмку…</Typography>}
      {plan.error && !cameraBusy && <Alert severity="error" action={<Button color="inherit" onClick={() => plan.refetch()}>Повторить</Button>}>{(plan.error as Error).message}</Alert>}
      {plan.data && valid && signature === debounced && !cameraBusy && <Box role="status">
        <Typography>{plan.data.configurations} конфигураций · {plan.data.frames} кадров · примерно {duration(plan.data.estimated_seconds)}</Typography>
        <Typography color="text.secondary">Место для сбора: до {size(plan.data.estimated_bytes)}. Оценка времени может измениться при съёмке.</Typography>
        {plan.data.warnings?.map((warning) => <Alert key={warning} severity="warning">{warning}</Alert>)}
      </Box>}
      <FormControlLabel label="Объектив закрыт: свет не попадает на сенсор" control={<Checkbox checked={covered} disabled={disabled} onChange={(event) => setCovered(event.target.checked)} />} />
      {!covered && !busy && <Typography variant="caption" color="text.secondary">Закройте объектив и подтвердите это перед запуском.</Typography>}
      <Button variant="contained" disabled={!ready} onClick={() => start.mutate(request)}>{start.isPending ? 'Запускаем…' : 'Собрать данные для темновых токов'}</Button>
    </Stack></CardContent></Card>
    <Card><CardContent><Stack spacing={2}>
      <Typography variant="h6">Сохранённые профили</Typography>
      {profiles.isPending && <LinearProgress aria-label="Загрузка профилей тёмного тока" />}
      {profiles.error && <Alert severity="error" action={<Button color="inherit" onClick={() => profiles.refetch()}>Повторить</Button>}>{(profiles.error as Error).message}</Alert>}
      {profiles.data?.profiles.length === 0 && <Typography color="text.secondary">Пока нет профилей. Завершённая съёмка сохранит первый профиль автоматически.</Typography>}
      {profiles.data?.profiles.map((profile) => <Box key={profile.id} sx={{ py: 1, borderBottom: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
        <Typography sx={{ fontWeight: 600 }}>{profile.name}</Typography>
        <Typography variant="body2" color="text.secondary">{profile.camera_model ?? 'Камера'}{profile.camera_serial ? ` · ${profile.camera_serial}` : ''} · {profile.configuration_count} конфигураций · {size(profile.bytes)}</Typography>
        <Typography variant="body2" color="text.secondary">Режим: {profile.mode ? `${profile.mode.replace('x', '×').replace('@', ' · ')} кадров/с` : 'не указан'}</Typography>
        <Typography variant="body2" color="text.secondary">{profile.ranges.exposure_us[0]}–{profile.ranges.exposure_us[1]} мкс · {profile.ranges.gain_db[0]}–{profile.ranges.gain_db[1]} дБ · {profile.pixel_formats.map((format) => format === 'mono16' ? '16 бит' : '8 бит').join(', ')} · {profile.binnings.map((item) => `${item.horizontal}×${item.vertical}`).join(', ')}</Typography>
        {profile.warnings.map((warning) => <Typography key={warning} color="warning.main" variant="body2">{warning}</Typography>)}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1 }}>
          <Button disabled={manage.isPending} onClick={() => { setManagementError(null); setManagement({ action: 'rename', profile, name: profile.name }) }}>Переименовать</Button>
          <Button color="error" disabled={manage.isPending || busy} onClick={() => { setManagementError(null); setManagement({ action: 'delete', profile, name: profile.name }) }}>Удалить</Button>
        </Box>
      </Box>)}
    </Stack></CardContent></Card>
    <Dialog open={!!management} onClose={() => { if (!manage.isPending) setManagement(null) }} fullWidth maxWidth="sm" aria-labelledby="dark-current-management-title">
      <DialogTitle id="dark-current-management-title">{management?.action === 'rename' ? 'Переименовать профиль' : 'Удалить профиль тёмного тока?'}</DialogTitle>
      <DialogContent><Stack spacing={2} sx={{ pt: 1 }}>
        {management?.action === 'rename' ? <TextField autoFocus fullWidth label="Название профиля" value={management.name} disabled={manage.isPending} slotProps={{ htmlInput: { maxLength: 200 } }}
          onChange={(event) => setManagement((current) => current ? { ...current, name: event.target.value } : current)} />
          : <DialogContentText sx={{ overflowWrap: 'anywhere' }}>Профиль «{management?.profile.name}» будет удалён. Уже собранные HSI останутся доступными.</DialogContentText>}
        {managementError && <Alert severity="error">{managementError}</Alert>}
      </Stack></DialogContent>
      <DialogActions><Button disabled={manage.isPending} onClick={() => setManagement(null)}>Отмена</Button>
        <Button variant="contained" color={management?.action === 'delete' ? 'error' : 'primary'} disabled={!management || manage.isPending || (management.action === 'delete' ? busy : !management.name.trim() || management.name.trim().length > 200)}
          onClick={() => { if (management) manage.mutate(management) }}>{manage.isPending ? 'Сохраняем…' : management?.action === 'delete' ? 'Удалить' : 'Сохранить'}</Button></DialogActions>
    </Dialog>
  </Stack>
}
