import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Card, CardContent,
  Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  FormControl, FormControlLabel, InputLabel, LinearProgress, MenuItem, Select, Stack, TextField, Typography,
} from '@mui/material'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import { api } from '../api/client'
import type { CalibrationDirectionChoice, CalibrationModelChoice, CalibrationProfile } from '../types/api'
import { BINNING_OPTIONS, DEFAULT_CAPTURE_MODE } from '../constants/capture'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { usePreviewStream } from '../hooks/usePreviewStream'
import { useSpectralRows } from '../hooks/useSpectralRows'
import { calibrationDirectionCaption, forgetCalibrationProfile, useCalibrationProfile } from '../hooks/useCalibrationProfile'
import { SpectrumChart } from '../components/SpectrumChart'
import { calibrationSignature, useCalibrationDraft } from '../hooks/useCalibrationDraft'

type ManagementAction = {
  kind: 'profile' | 'reference'
  action: 'rename' | 'delete'
  id: string
  label: string
  name: string
}

export function CalibrationPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { rows } = useSpectralRows()
  const { setProfile } = useCalibrationProfile()
  const { draft, setter, reconcileReferences, updateSavedProfile, currentSignature } = useCalibrationDraft()
  const { objectId, exposure, gain, pixelFormat, binningId, frame, region, minimum, maximum, channels,
    direction = 'auto', model = 'auto', useDerivative = true, measurements, result, name, saved, error } = draft
  const setObjectId = setter('objectId'), setExposure = setter('exposure'), setGain = setter('gain')
  const setPixelFormat = setter('pixelFormat'), setBinningId = setter('binningId')
  const setFrame = setter('frame'), setRegion = setter('region')
  const setMinimum = setter('minimum'), setMaximum = setter('maximum'), setChannels = setter('channels')
  const setDirection = setter('direction')
  const setModel = setter('model'), setUseDerivative = setter('useDerivative')
  const setMeasurements = setter('measurements'), setResult = setter('result')
  const setName = setter('name'), setSaved = setter('saved'), setError = setter('error'), setPending = setter('pending')
  const pointerStart = useRef<{ x: number; y: number } | null>(null)
  const referenceFileInput = useRef<HTMLInputElement>(null)
  const [importMessage, setImportMessage] = useState<{ severity: 'success' | 'error'; text: string } | null>(null)
  const [management, setManagement] = useState<ManagementAction | null>(null)
  const [managementError, setManagementError] = useState<string | null>(null)
  const [managementMessage, setManagementMessage] = useState<string | null>(null)
  const { data: camera } = useQuery({ queryKey: ['camera-status'], queryFn: api.getCameraStatus, refetchInterval: 2000 })
  const references = useQuery({ queryKey: ['calibration-references'], queryFn: api.getCalibrationReferences })
  const profiles = useQuery({ queryKey: ['calibration'], queryFn: api.getCalibration })
  const selected = references.data?.objects.find((item) => item.id === objectId)
  const exposurePreview = useDebouncedValue(exposure, 350)
  const gainPreview = useDebouncedValue(gain, 350)
  const binning = useMemo(() => {
    const option = BINNING_OPTIONS.find((item) => item.id === binningId) ?? BINNING_OPTIONS[1]
    return { horizontal: option.horizontal, vertical: option.vertical }
  }, [binningId])
  const preview = usePreviewStream(!!camera?.connected && !camera.recording_active && !camera.dark_current_active, {
    mode: DEFAULT_CAPTURE_MODE, pixelFormat, exposureUs: exposurePreview, gainDb: gainPreview, binning,
  })
  useEffect(() => {
    if (references.data) reconcileReferences(references.data.objects)
  }, [references.data, reconcileReferences])
  useEffect(() => {
    if (profiles.data && saved && !profiles.data.profiles.some((profile) => profile.name === saved)) updateSavedProfile(saved)
  }, [profiles.data, saved, updateSavedProfile])
  const manage = useMutation({
    onMutate: async (snapshot: ManagementAction) => {
      setManagementError(null); setManagementMessage(null); setPending(true)
      await queryClient.cancelQueries({ queryKey: [snapshot.kind === 'reference' ? 'calibration-references' : 'calibration'] })
    },
    mutationFn: async (snapshot: ManagementAction) => {
      if (snapshot.kind === 'reference') return { kind: 'reference' as const, catalog: snapshot.action === 'rename'
        ? await api.renameCalibrationReference(snapshot.id, snapshot.name.trim()) : await api.deleteCalibrationReference(snapshot.id) }
      const profile = snapshot.action === 'rename' ? await api.renameCalibrationProfile(snapshot.id, snapshot.name.trim())
        : (await api.deleteCalibrationProfile(snapshot.id), undefined)
      return { kind: 'profile' as const, profile }
    },
    onSuccess: async (response, snapshot) => {
      if (response.kind === 'reference') {
        queryClient.setQueryData(['calibration-references'], response.catalog)
        reconcileReferences(response.catalog.objects)
        await queryClient.invalidateQueries({ queryKey: ['calibration-references'] })
      } else {
        queryClient.setQueryData<{ profiles: CalibrationProfile[] }>(['calibration'], (previous) => previous ? {
          profiles: previous.profiles.flatMap((profile) => profile.name !== snapshot.id ? [profile]
            : response.profile ? [response.profile] : []),
        } : previous)
        if (snapshot.action === 'delete') {
          forgetCalibrationProfile(snapshot.id)
          updateSavedProfile(snapshot.id)
        } else updateSavedProfile(snapshot.id, response.profile?.display_name ?? snapshot.name.trim())
        await queryClient.invalidateQueries({ queryKey: ['calibration'] })
      }
      setManagementMessage(snapshot.action === 'rename' ? `Название «${snapshot.label}» изменено на «${snapshot.name.trim()}».`
        : `${snapshot.kind === 'profile' ? 'Профиль' : 'Эталон'} «${snapshot.label}» удалён.`)
      setManagement(null)
    },
    onError: (err: Error) => setManagementError(err.message),
    onSettled: () => setPending(false),
  })
  const openManagement = (kind: ManagementAction['kind'], action: ManagementAction['action'], id: string, label: string) => {
    setManagementError(null)
    setManagement({ kind, action, id, label, name: label })
  }
  const importReferences = useMutation({
    onMutate: () => { setImportMessage(null); setPending(true) },
    onSettled: () => setPending(false),
    mutationFn: (file: File) => {
      if (file.size > 2 * 1024 * 1024) throw new Error('Размер JSON превышает 2 МБ. Выберите файл меньшего размера.')
      return api.importCalibrationReferences(file)
    },
    onSuccess: (catalog) => {
      queryClient.setQueryData(['calibration-references'], { revision: catalog.revision, objects: catalog.objects })
      const importedId = catalog.imported_ids[0]
      if (importedId) setObjectId(importedId)
      const firstLabel = catalog.objects.find((item) => item.id === importedId)?.label
      setImportMessage({ severity: 'success', text: `Загружено объектов: ${catalog.imported_ids.length}.${firstLabel ? ` Выбран «${firstLabel}».` : ''}` })
    },
    onError: (err: Error) => setImportMessage({ severity: 'error', text: err.message }),
  })
  const signature = calibrationSignature(draft)
  const capture = useMutation({
    onMutate: () => setPending(true),
    onSettled: () => setPending(false),
    mutationFn: () => api.measureCalibration(objectId, region, {
      mode: DEFAULT_CAPTURE_MODE, pixel_format: pixelFormat, exposure_us: exposure, gain_db: gain,
      binning, roi: null, frame_width: frame.width, frame_height: frame.height,
    }),
    onSuccess: (measurement) => { setMeasurements((items) => [...items, measurement]); setError(null) },
    onError: (err: Error) => setError(err.message),
  })
  const remove = useMutation({
    onMutate: () => setPending(true),
    mutationFn: (id: string) => api.removeCalibrationMeasurement(id),
    onSettled: (_, _err, id) => { setMeasurements((items) => items.filter((item) => item.measurement_id !== id)); setPending(false) },
  })
  const solve = useMutation({
    onMutate: () => setPending(true),
    onSettled: () => setPending(false),
    mutationFn: (snapshot: { signature: string; ids: string[]; minimum: number; maximum: number; channels: number;
      direction: CalibrationDirectionChoice; model: CalibrationModelChoice; useDerivative: boolean }) =>
      api.solveCalibration(snapshot.ids, snapshot.minimum, snapshot.maximum, snapshot.channels, snapshot.direction, snapshot.model, snapshot.useDerivative),
    onSuccess: (data, snapshot) => {
      if (snapshot.signature !== currentSignature()) { setError('Параметры изменились. Повторите расчёт.'); return }
      setResult(data); setSaved(null); setError(null)
    },
    onError: (err: Error) => setError(err.message),
  })
  const save = useMutation({
    onMutate: async () => {
      setPending(true)
      await queryClient.cancelQueries({ queryKey: ['calibration'] })
    },
    onSettled: () => setPending(false),
    mutationFn: () => api.saveCalibration(name.trim(), result!.result_id),
    onSuccess: (profile) => {
      queryClient.setQueryData<{ profiles: CalibrationProfile[] }>(['calibration'], (previous) => ({
        profiles: [...(previous?.profiles ?? []).filter((item) => item.name !== profile.name), profile],
      }))
      setSaved(profile.name); setError(null); queryClient.invalidateQueries({ queryKey: ['calibration'] })
    },
    onError: (err: Error) => setError(err.message),
  })
  const busy = draft.pending || capture.isPending || solve.isPending || save.isPending || remove.isPending || importReferences.isPending || manage.isPending
  const regionValid = Object.values(region).every(Number.isInteger)
    && region.x_start >= 0 && region.y_start >= 0 && region.x_end > region.x_start && region.y_end > region.y_start
    && region.x_end <= frame.width && region.y_end <= frame.height
  const rangeValid = Number.isFinite(minimum) && Number.isFinite(maximum) && minimum < maximum
    && Number.isInteger(channels) && channels >= 2 && channels <= 2048
  const resultModel = result?.model ?? (result?.method === 'monotonic_polynomial_normalized' ? 'nonlinear' : 'linear')
  const staleReferences = measurements.some((item) => {
    const reference = references.data?.objects.find((current) => current.id === item.object_id)
    if (!reference) return true
    return item.object_reference_revision && reference.revision
      ? item.object_reference_revision !== reference.revision
      : item.reference_revision !== references.data?.revision
  })
  const onFrame = () => {
    const image = preview.imgRef.current
    if (!image?.naturalWidth) return
    const next = { width: image.naturalWidth, height: image.naturalHeight }
    if (next.width !== frame.width || next.height !== frame.height) {
      setFrame(next)
      setRegion({ x_start: Math.floor(next.width / 4), x_end: Math.floor(next.width * 3 / 4),
        y_start: Math.min(rows.start, next.height - 2), y_end: Math.min(rows.end, next.height) })
    }
  }
  const coordinate = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return { x: Math.max(0, Math.min(frame.width, Math.round((event.clientX - bounds.left) / bounds.width * frame.width))),
      y: Math.max(0, Math.min(frame.height, Math.round((event.clientY - bounds.top) / bounds.height * frame.height))) }
  }
  const updateRectangle = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointerStart.current) return
    const point = coordinate(event), start = pointerStart.current
    setRegion({ x_start: Math.min(start.x, point.x), x_end: Math.max(start.x, point.x),
      y_start: Math.min(start.y, point.y), y_end: Math.max(start.y, point.y) })
  }
  return <Stack spacing={3}>
    <Box><Typography variant="h5">Калибровка</Typography>
      <Typography color="text.secondary">Выберите эталон, выделите его в Preview и добавьте измерение. Несколько разных объектов уточнят спектральную область.</Typography></Box>
    {(error || references.error) && <Alert severity="error">{error ?? (references.error as Error).message}</Alert>}
    {managementMessage && <Alert severity="success" onClose={() => setManagementMessage(null)}>{managementMessage}</Alert>}
    {references.isPending && <LinearProgress />}
    {!camera?.connected && <Alert severity="info">Для измерений подключите камеру на вкладке «Подключение». Эталоны и сохранённые результаты доступны без камеры.</Alert>}
    {camera?.dark_current_active && <Alert severity="info">Камера снимает тёмный ток. Измерение эталонов доступно после завершения или отмены съёмки.</Alert>}
    {camera?.recording_active && <Alert severity="info">Дождитесь завершения съёмки, чтобы измерить эталоны.</Alert>}
    <Accordion disableGutters><AccordionSummary expandIcon={<ExpandMoreIcon />}>Сохранённые профили</AccordionSummary>
      <AccordionDetails><Stack spacing={2}>
        {profiles.isPending && <LinearProgress />}
        {profiles.error && <Alert severity="error">{(profiles.error as Error).message}</Alert>}
        {profiles.data?.profiles.length === 0 && <Typography color="text.secondary">Сохранённых профилей пока нет.</Typography>}
        {(profiles.data?.profiles ?? []).map((profile) => {
          const label = profile.display_name ?? (profile.name === 'default' ? 'Базовый профиль' : profile.name)
          const grid = profile.result
          return <Box key={profile.name} sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Box sx={{ flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}>
              <Typography>{label}</Typography>
              <Typography variant="caption" color="text.secondary">{grid
                ? `${grid.wavelengths_nm.length} каналов · ${grid.wavelengths_nm[0].toFixed(1)}–${grid.wavelengths_nm.at(-1)!.toFixed(1)} нм`
                : 'Ручная спектральная область'}{profile.name === 'default' ? ' · Базовый профиль нельзя удалить' : ''}</Typography>
            </Box>
            <Button disabled={busy} onClick={() => openManagement('profile', 'rename', profile.name, label)} aria-label={`Переименовать профиль ${label}`}>Переименовать</Button>
            <Button color="error" disabled={busy || profile.name === 'default' || !!camera?.recording_active} onClick={() => openManagement('profile', 'delete', profile.name, label)} aria-label={`Удалить профиль ${label}`}>Удалить</Button>
          </Box>
        })}
        {camera?.recording_active && <Typography variant="caption" color="text.secondary">Удаление профилей доступно после завершения записи и её обработки.</Typography>}
      </Stack></AccordionDetails>
    </Accordion>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(280px, 2fr) minmax(0, 3fr)' }, gap: 2 }}>
      <Card><CardContent><Stack spacing={2}>
        <Typography variant="h6">1. Объект калибровки</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
          <FormControl fullWidth sx={{ minWidth: 0 }}><InputLabel>Эталон</InputLabel>
            <Select value={selected ? objectId : ''} label="Эталон" disabled={busy || references.isPending || !references.data?.objects.length} onChange={(event) => setObjectId(event.target.value)}>
              {(references.data?.objects ?? []).map((item) => <MenuItem key={item.id} value={item.id}>{item.label}</MenuItem>)}
            </Select></FormControl>
          <Button variant="outlined" disabled={busy} onClick={() => referenceFileInput.current?.click()} sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
            {importReferences.isPending ? 'Загружаем…' : 'Загрузить JSON'}
          </Button>
          <input ref={referenceFileInput} type="file" accept=".json,application/json" aria-label="Загрузить JSON эталонов" disabled={busy} style={{ display: 'none' }}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file && !busy) importReferences.mutate(file)
            }} />
        </Stack>
        {importReferences.isPending && <LinearProgress aria-label="Загрузка эталонов" />}
        {importMessage && <Alert severity={importMessage.severity}>{importMessage.text}</Alert>}
        {references.data?.objects.length === 0 && <Alert severity="info">Эталонов пока нет. Загрузите JSON, чтобы добавить объект.</Alert>}
        {selected && <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button disabled={busy} onClick={() => openManagement('reference', 'rename', selected.id, selected.label)}>Переименовать эталон</Button>
          <Button color="error" disabled={busy} onClick={() => openManagement('reference', 'delete', selected.id, selected.label)}>Удалить эталон</Button>
        </Box>}
        <Accordion disableGutters><AccordionSummary expandIcon={<ExpandMoreIcon />}>Формат JSON</AccordionSummary><AccordionDetails><Stack spacing={1}>
          <Typography variant="body2">Один файл может содержать несколько объектов. Длины волн — в нм, строго возрастают; массивы одинаковой длины, не меньше 3 значений. Интенсивность — конечные числа, спектр не должен быть постоянным. Файл до 2 МБ.</Typography>
          <Box component="pre" sx={{ m: 0, fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify({ 'Мой эталон': { wavelengths: [400, 500, 600], intensity: [10, 20, 15] } }, null, 2)}</Box>
          <Typography variant="caption" color="text.secondary">Пример показывает формат; значения замените своим измеренным эталоном.</Typography>
          <Typography variant="caption" color="text.secondary">Необязательное поле label внутри объекта задаёт название для списка. Загруженные объекты добавляются к существующим эталонам.</Typography>
        </Stack></AccordionDetails></Accordion>
        {selected && <SpectrumChart title={`Эталон: ${selected.label}`} x={selected.wavelengths_nm} series={[{ label: 'Эталон', values: selected.intensity, color: '#38bdf8' }]} />}
        <Accordion disableGutters><AccordionSummary expandIcon={<ExpandMoreIcon />}>Настройки камеры</AccordionSummary><AccordionDetails><Stack spacing={2}>
          <TextField label="Экспозиция, мкс" type="number" value={exposure} disabled={busy} onChange={(event) => setExposure(Number(event.target.value))} />
          <TextField label="Усиление, дБ" type="number" value={gain} disabled={busy} onChange={(event) => setGain(Number(event.target.value))} />
          <FormControl fullWidth><InputLabel>Глубина сигнала</InputLabel><Select value={pixelFormat} label="Глубина сигнала" disabled={busy} onChange={(event) => setPixelFormat(event.target.value)}>
            <MenuItem value="mono8">8 бит</MenuItem><MenuItem value="mono16">16 бит</MenuItem></Select></FormControl>
          <FormControl fullWidth><InputLabel>Биннинг</InputLabel><Select value={binningId} label="Биннинг" disabled={busy || measurements.length > 0} onChange={(event) => setBinningId(event.target.value)}>
            {BINNING_OPTIONS.map((item) => <MenuItem key={item.id} value={item.id}>{item.label}</MenuItem>)}</Select></FormControl>
          <Typography variant="caption" color="text.secondary">Полный кадр без ROI сенсора. Для всех объектов сохраняйте один биннинг. Экспозицию можно менять, избегая пересвета.</Typography>
        </Stack></AccordionDetails></Accordion>
      </Stack></CardContent></Card>
      <Card><CardContent><Stack spacing={2}>
        <Typography variant="h6">2. Область объекта в Preview</Typography>
        <Typography variant="body2" color="text.secondary">Обведите серую полосу или линию объекта. X выбирает участок объекта; Y указывает нужный спектральный порядок и служит подсказкой для поиска.</Typography>
        {preview.error && <Alert severity="warning">{preview.error}</Alert>}
        <Box sx={{ position: 'relative', minHeight: frame.width ? undefined : 200, bgcolor: '#000', borderRadius: 1, overflow: 'hidden', touchAction: 'none', cursor: busy ? 'wait' : 'crosshair' }}
          onPointerDown={(event) => { if (!busy && frame.width) { event.currentTarget.setPointerCapture(event.pointerId); pointerStart.current = coordinate(event) } }}
          onPointerMove={updateRectangle} onPointerUp={(event) => { updateRectangle(event); pointerStart.current = null }} onPointerCancel={() => { pointerStart.current = null }}>
          <img ref={preview.imgRef} alt="Preview для выделения объекта калибровки" onLoad={onFrame} draggable={false} style={{ width: '100%', display: 'block' }} />
          {regionValid && <Box aria-label="Выделенная область объекта" sx={{ pointerEvents: 'none', position: 'absolute',
            left: `${region.x_start / frame.width * 100}%`, top: `${region.y_start / frame.height * 100}%`,
            width: `${(region.x_end - region.x_start) / frame.width * 100}%`, height: `${(region.y_end - region.y_start) / frame.height * 100}%`,
            border: '2px solid #38bdf8', bgcolor: 'rgba(56,189,248,.12)' }} />}
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
          {([['x_start', 'X начало'], ['x_end', 'X конец'], ['y_start', 'Y начало объекта'], ['y_end', 'Y конец объекта']] as const).map(([key, label]) =>
            <TextField key={key} label={label} type="number" value={region[key]} disabled={busy} onChange={(event) => setRegion({ ...region, [key]: Number(event.target.value) })} />)}
        </Box>
        <Typography variant="caption" color="text.secondary">{frame.width ? `Кадр ${frame.width}×${frame.height}. Конечные X и Y не включаются.` : 'Ожидание кадра камеры…'}</Typography>
        {frame.width > 0 && !regionValid && <Alert severity="warning">Выделите ненулевую область внутри кадра.</Alert>}
        <Button variant="contained" disabled={busy || !camera?.connected || camera.recording_active || camera.dark_current_active || !regionValid || !selected || !!preview.error || exposure !== exposurePreview || gain !== gainPreview}
          onClick={() => { setError(null); capture.mutate() }}>{capture.isPending ? 'Измеряем 8 кадров…' : 'Добавить измерение объекта'}</Button>
      </Stack></CardContent></Card>
    </Box>
    <Card><CardContent><Stack spacing={2}>
      <Typography variant="h6">3. Измерения и диапазон съёмки</Typography>
      {measurements.length === 0 ? <Typography color="text.secondary">Пока нет измерений. Добавьте первый объект; затем можно выбрать другой эталон и повторить.</Typography> : measurements.map((item) =>
        <Box key={item.measurement_id} sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <Box sx={{ flexGrow: 1 }}><Typography>{item.label} · {item.frame_count} кадров · {item.bit_depth} бит</Typography>
            <Typography variant="caption" color="text.secondary">X {item.region.x_start}–{item.region.x_end}, Y {item.region.y_start}–{item.region.y_end} · пересвет {(item.saturated_fraction * 100).toFixed(1)}%</Typography></Box>
          <Button color="inherit" disabled={busy} onClick={() => remove.mutate(item.measurement_id)} aria-label={`Удалить измерение ${item.label}`}>Удалить</Button>
        </Box>)}
      {staleReferences && <Alert severity="warning">Эталоны изменились. Удалите старые измерения и снимите объекты повторно.</Alert>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, gap: 2 }}>
        <TextField label="Начало диапазона, нм" type="number" value={minimum} disabled={busy} onChange={(event) => setMinimum(Number(event.target.value))} />
        <TextField label="Конец диапазона, нм" type="number" value={maximum} disabled={busy} onChange={(event) => setMaximum(Number(event.target.value))} />
        <TextField label="Спектральных каналов" type="number" value={channels} disabled={busy} onChange={(event) => setChannels(Number(event.target.value))} />
        <FormControl fullWidth sx={{ gridColumn: { sm: '1 / -1' } }}><InputLabel>Направление спектра</InputLabel>
          <Select value={direction} label="Направление спектра" disabled={busy} onChange={(event) => setDirection(event.target.value as CalibrationDirectionChoice)}>
            <MenuItem value="auto">Автоматически</MenuItem>
            <MenuItem value="increasing">Длина волны растёт с Y</MenuItem>
            <MenuItem value="decreasing">Длина волны уменьшается с Y</MenuItem>
          </Select></FormControl>
      </Box>
      <Typography variant="caption" color="text.secondary">{model === 'auto' ? 'Автоматическая модель, включая нелинейную' : 'Линейная модель'} · {useDerivative ? 'сигнал и первая производная' : 'только сигнал'}</Typography>
      <Accordion disableGutters><AccordionSummary expandIcon={<ExpandMoreIcon />}>Настройки расчёта</AccordionSummary>
        <AccordionDetails><Stack spacing={2}>
          <FormControl fullWidth><InputLabel id="calibration-model-label">Модель спектральной шкалы</InputLabel>
            <Select value={model} label="Модель спектральной шкалы" labelId="calibration-model-label" disabled={busy}
              onChange={(event) => setModel(event.target.value as CalibrationModelChoice)}>
              <MenuItem value="auto">Автоматически (включая нелинейную)</MenuItem>
              <MenuItem value="linear">Линейная</MenuItem>
            </Select></FormControl>
          <FormControlLabel label="Учитывать первую производную" control={<Checkbox checked={useDerivative} disabled={busy}
            onChange={(event) => setUseDerivative(event.target.checked)} />} />
        </Stack></AccordionDetails>
      </Accordion>
      {!rangeValid && <Alert severity="warning">Начало должно быть меньше конца; число каналов — целое от 2 до 2048.</Alert>}
      <Typography variant="caption" color="text.secondary">Измерения доступны до перезапуска программы. Сохранённые профили сохраняются на диске.</Typography>
      <Button variant="contained" disabled={busy || !measurements.length || !rangeValid || staleReferences} onClick={() => {
        setError(null); setResult(null); setSaved(null)
        solve.mutate({ signature, ids: measurements.map((item) => item.measurement_id), minimum, maximum, channels, direction, model, useDerivative })
      }}>{solve.isPending ? 'Подбираем область и сетку…' : 'Рассчитать калибровку'}</Button>
      {busy && <LinearProgress />}
    </Stack></CardContent></Card>
    {result && <Card><CardContent><Stack spacing={2}>
      <Typography variant="h6">4. Предложенная калибровка</Typography>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Chip label={`Y ${result.roi_y_start}–${result.roi_y_end} (конец не включается)`} />
        <Chip label={`${result.wavelengths_nm.length} каналов`} />
        <Chip label={`Ошибка формы ${(result.normalized_rmse * 100).toFixed(1)}%`} />
        <Chip label={resultModel === 'nonlinear' ? 'Нелинейная модель' : 'Линейная модель'} />
      </Box>
      <Typography variant="body2">{result.use_derivative ? 'Подгонка сигнала и первой производной' : 'Подгонка сигнала'}</Typography>
      <Typography variant="body2">{calibrationDirectionCaption(result)}</Typography>
      {result.direction_source && <Typography variant="caption" color="text.secondary">{
        result.direction_source === 'diffraction_orders' ? 'Направление определено автоматически по геометрии дифракционных порядков.'
          : result.direction_source === 'manual' ? 'Направление задано вручную.' : 'Направление выбрано по сходству спектров.'
      }</Typography>}
      {result.direction_check && <Typography variant="caption" color="text.secondary">
        Нулевой порядок: Y{result.direction_check.zero_order_row.toFixed(1)}; выбранная линия: Y{result.direction_check.selected_line_row.toFixed(1)}; зеркальная линия: Y{result.direction_check.mirror_line_row.toFixed(1)}.
      </Typography>}
      <Typography variant="caption" color="text.secondary">{resultModel === 'nonlinear' ? 'Нелинейное' : 'Линейное'} соответствие длины волны строке; дробные строки интерполируются при сборке.</Typography>
      {result.warnings.map((warning, index) => <Alert key={index} severity="warning">{warning}</Alert>)}
      {result.object_fits.map((fit) => <Box key={fit.measurement_id}>
        <Typography variant="subtitle2">{measurements.find((item) => item.measurement_id === fit.measurement_id)?.label ?? fit.object_id} · корреляция {fit.correlation.toFixed(3)}</Typography>
        <SpectrumChart title={`Сравнение спектров ${fit.object_id}`} x={fit.wavelengths_nm} series={[
          { label: 'Эталон', values: fit.reference_normalized, color: '#38bdf8' },
          { label: 'Камера, нормализовано', values: fit.measured_normalized, color: '#fbbf24' },
        ]} />
      </Box>)}
      <Accordion disableGutters><AccordionSummary expandIcon={<ExpandMoreIcon />}>Диагностика подгонки</AccordionSummary>
        <AccordionDetails><Stack spacing={2}>
          <Typography variant="body2">Метод: {result.method}</Typography>
          <Typography variant="body2">Первая производная: {result.use_derivative ? 'включена' : 'выключена'}</Typography>
          {result.use_derivative && <>
            <Typography variant="body2">Ошибка производной (относительная): {result.derivative_rmse != null && Number.isFinite(result.derivative_rmse) ? result.derivative_rmse.toFixed(3) : '—'}</Typography>
            <Typography variant="caption" color="text.secondary">Производная нормализованного сигнала по длине волны, 1/нм, после мягкого сглаживания. Относительная ошибка безразмерная.</Typography>
            {result.object_fits.map((fit) => <Box key={fit.measurement_id}>
              <Typography variant="subtitle2">{measurements.find((item) => item.measurement_id === fit.measurement_id)?.label ?? fit.object_id} · ошибка производной {fit.derivative_rmse != null && Number.isFinite(fit.derivative_rmse) ? fit.derivative_rmse.toFixed(3) : '—'}</Typography>
              {fit.reference_derivative?.length === fit.wavelengths_nm.length && fit.measured_derivative?.length === fit.wavelengths_nm.length
                && <SpectrumChart title={`Первая производная ${fit.object_id}, 1/нм`} x={fit.wavelengths_nm} series={[
                  { label: 'Эталон, производная', values: fit.reference_derivative, color: '#38bdf8' },
                  { label: 'Камера, производная', values: fit.measured_derivative, color: '#fbbf24' },
                ]} />}
            </Box>)}
          </>}
        </Stack></AccordionDetails>
      </Accordion>
      <Accordion disableGutters><AccordionSummary expandIcon={<ExpandMoreIcon />}>Сетка длин волн и строк</AccordionSummary><AccordionDetails>
        <Typography variant="caption" component="p" sx={{ overflowWrap: 'anywhere' }}>Длины волн, нм: {result.wavelengths_nm.map((value) => value.toFixed(2)).join(', ')}</Typography>
        <Typography variant="caption" component="p" sx={{ overflowWrap: 'anywhere', mt: 1 }}>Строки Y: {result.spectral_sampling_rows.map((value) => value.toFixed(3)).join(', ')}</Typography>
      </AccordionDetails></Accordion>
      <TextField label="Название профиля" value={name} disabled={busy || !!saved} onChange={(event) => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
      {saved ? <><Alert severity="success">Профиль «{name}» сохранён и доступен в съёмке и сборке.</Alert>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          <Button variant="contained" onClick={() => { setProfile(saved); navigate('/capture') }}>Использовать в съёмке</Button>
          <Button variant="outlined" onClick={() => { setProfile(saved); navigate('/build') }}>Использовать в сборке</Button>
        </Box></> : <Button variant="contained" disabled={busy || !name.trim()} onClick={() => save.mutate()}>{save.isPending ? 'Сохраняем…' : 'Сохранить калибровку'}</Button>}
    </Stack></CardContent></Card>}
    <Dialog open={!!management} onClose={() => { if (!manage.isPending) setManagement(null) }} maxWidth="sm" fullWidth aria-labelledby="calibration-management-title">
      {management && <>
        <DialogTitle id="calibration-management-title">{management.action === 'rename' ? 'Переименовать' : 'Удалить'} {management.kind === 'profile' ? 'профиль' : 'эталон'}</DialogTitle>
        <DialogContent>
          {management.action === 'rename' ? <TextField autoFocus fullWidth margin="dense" label="Название" value={management.name} disabled={manage.isPending}
            onChange={(event) => setManagement({ ...management, name: event.target.value })}
            slotProps={{ htmlInput: { maxLength: management.kind === 'profile' ? 120 : 200 } }} />
            : <DialogContentText>Удалить «{management.label}»? {management.kind === 'reference'
              ? 'Измерения этого эталона будут исключены из текущего расчёта. Сохранённые калибровки сохранятся.'
              : 'Профиль перестанет быть доступен для новой съёмки и сборки. Записи с сохранённой сеткой и готовые кубы сохранятся.'}</DialogContentText>}
          {managementError && <Alert severity="error" sx={{ mt: 2 }}>{managementError}</Alert>}
          {management.kind === 'profile' && management.action === 'delete' && camera?.recording_active && <Alert severity="warning" sx={{ mt: 2 }}>Дождитесь завершения записи и её обработки.</Alert>}
          {manage.isPending && <LinearProgress sx={{ mt: 2 }} aria-label="Сохранение изменений" />}
        </DialogContent>
        <DialogActions>
          <Button autoFocus={management.action === 'delete'} disabled={manage.isPending} onClick={() => setManagement(null)}>Отмена</Button>
          <Button variant="contained" color={management.action === 'delete' ? 'error' : 'primary'} disabled={manage.isPending || (management.action === 'rename' && !management.name.trim()) || (management.kind === 'profile' && management.action === 'delete' && !!camera?.recording_active)}
            onClick={() => manage.mutate({ ...management })}>{manage.isPending ? 'Сохраняем…' : management.action === 'rename' ? 'Сохранить' : 'Удалить'}</Button>
        </DialogActions>
      </>}
    </Dialog>
  </Stack>
}
