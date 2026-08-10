import BluetoothIcon from '@mui/icons-material/Bluetooth'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import SearchIcon from '@mui/icons-material/Search'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  Slider,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import type { SliderDevice, SliderStatus } from '../types/api'

const sliderQueryKey = ['slider-status'] as const
const DEFAULT_SLIDER_SPEED_PERCENT = 90
const SLIDER_SPEED_ANCHORS = [
  { percent: 0, speed: 0 },
  { percent: 20, speed: 167 },
  { percent: 50, speed: 964 },
  { percent: 100, speed: 74800 },
] as const

function sliderSpeedCommandForPercent(percent: number): number {
  for (let index = 0; index < SLIDER_SPEED_ANCHORS.length - 1; index += 1) {
    const low = SLIDER_SPEED_ANCHORS[index]
    const high = SLIDER_SPEED_ANCHORS[index + 1]
    if (percent <= high.percent) {
      const ratio = (percent - low.percent) / (high.percent - low.percent)
      return Math.round(low.speed + ratio * (high.speed - low.speed))
    }
  }
  return SLIDER_SPEED_ANCHORS[SLIDER_SPEED_ANCHORS.length - 1].speed
}

export function ConnectionPage() {
  const queryClient = useQueryClient()
  const [serial, setSerial] = useState('')
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [sliderError, setSliderError] = useState<string | null>(null)
  const [devices, setDevices] = useState<SliderDevice[] | null>(null)
  const [manualJogActive, setManualJogActive] = useState(false)
  const [sliderStopping, setSliderStopping] = useState(false)
  const activeJog = useRef(false)
  const jogHeartbeat = useRef<number | null>(null)
  const jogRequest = useRef<Promise<SliderStatus> | null>(null)
  const jogGeneration = useRef(0)
  const controlSequence = useRef(Date.now() * 1000)
  const stopInProgress = useRef(false)

  const { data: cameraStatus, isLoading: cameraLoading } = useQuery({
    queryKey: ['camera-status'],
    queryFn: api.getCameraStatus,
    refetchInterval: 2000,
  })

  const { data: sliderStatus } = useQuery({
    queryKey: sliderQueryKey,
    queryFn: api.getSliderStatus,
    refetchInterval: (query) => (query.state.data?.connected ? 1000 : 5000),
  })

  useEffect(() => {
    if (cameraStatus?.connected) setCameraError(null)
  }, [cameraStatus?.connected])

  const connectCamera = useMutation({
    mutationFn: () => api.connectCamera(serial.trim() || undefined),
    onSuccess: () => {
      setCameraError(null)
      queryClient.invalidateQueries({ queryKey: ['camera-status'] })
    },
    onError: (err: Error) => setCameraError(err.message),
  })

  const disconnectCamera = useMutation({
    mutationFn: api.disconnectCamera,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['camera-status'] }),
    onError: (err: Error) => setCameraError(err.message),
  })

  const scanSliders = useMutation({
    mutationFn: api.scanSliders,
    onSuccess: (found) => {
      setDevices(found)
      setSliderError(null)
    },
    onError: (err: Error) => setSliderError(err.message),
  })

  const connectSlider = useMutation({
    mutationFn: api.connectSlider,
    onSuccess: (status) => {
      queryClient.setQueryData(sliderQueryKey, status)
      setSliderError(null)
    },
    onError: (err: Error) => setSliderError(err.message),
  })

  const disconnectSlider = useMutation({
    mutationFn: api.disconnectSlider,
    onSuccess: (status) => {
      queryClient.setQueryData(sliderQueryKey, status)
      setDevices(null)
    },
    onError: (err: Error) => setSliderError(err.message),
  })

  const setPoint = useMutation({
    mutationFn: api.setSliderPoint,
    onSuccess: (status) => {
      queryClient.setQueryData(sliderQueryKey, status)
      setSliderError(null)
    },
    onError: (err: Error) => setSliderError(err.message),
  })

  const clearJogHeartbeat = useCallback(() => {
    if (jogHeartbeat.current != null) {
      window.clearInterval(jogHeartbeat.current)
      jogHeartbeat.current = null
    }
  }, [])

  const nextControlSequence = useCallback(() => {
    controlSequence.current += 1
    return controlSequence.current
  }, [])

  const queueJog = useCallback((direction: 'left' | 'right', speed: number) => {
    if (!activeJog.current || jogRequest.current != null) return
    const generation = jogGeneration.current
    const command = api.jogSlider(direction, speed, nextControlSequence())
    jogRequest.current = command
    void command
      .then((status) => queryClient.setQueryData(sliderQueryKey, status))
      .catch((err: Error) => {
        if (generation !== jogGeneration.current || !activeJog.current) return
        activeJog.current = false
        setManualJogActive(false)
        clearJogHeartbeat()
        setSliderError(err.message)
        void api.emergencyStopSlider(nextControlSequence())
          .then((status) => queryClient.setQueryData(sliderQueryKey, status))
          .catch((stopError: Error) => {
            setSliderError(`Команда движения завершилась ошибкой; STOP не подтверждён: ${stopError.message}`)
          })
      })
      .finally(() => {
        if (jogRequest.current === command) jogRequest.current = null
      })
  }, [clearJogHeartbeat, nextControlSequence, queryClient])

  const stopJog = useCallback((force = false) => {
    if (!activeJog.current && !force) return
    const generation = jogGeneration.current
    const pendingJog = jogRequest.current
    activeJog.current = false
    setManualJogActive(false)
    clearJogHeartbeat()

    stopInProgress.current = true
    setSliderStopping(true)
    void (async () => {
      try {
        let status: SliderStatus
        try {
          status = await api.stopSlider(nextControlSequence())
        } catch {
          status = await api.emergencyStopSlider(nextControlSequence())
        }
        queryClient.setQueryData(sliderQueryKey, status)

        // A request that had already reached fetch() may finish after the first
        // STOP on an older backend. Repeat STOP after it settles; the backend
        // sequence guard also rejects that stale jog on updated installations.
        if (pendingJog != null) {
          await pendingJog.catch(() => undefined)
          if (!activeJog.current && generation === jogGeneration.current) {
            status = await api.emergencyStopSlider(nextControlSequence())
            queryClient.setQueryData(sliderQueryKey, status)
          }
        }
        setSliderError(null)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setSliderError(`Остановка не подтверждена: ${message}`)
      } finally {
        if (generation === jogGeneration.current) {
          stopInProgress.current = false
          setSliderStopping(false)
        }
      }
    })()
  }, [clearJogHeartbeat, nextControlSequence, queryClient])

  const startJog = (direction: 'left' | 'right', speed: number) => {
    if (activeJog.current || stopInProgress.current) return
    jogGeneration.current += 1
    activeJog.current = true
    setManualJogActive(true)
    setSliderError(null)
    queueJog(direction, speed)
    jogHeartbeat.current = window.setInterval(() => {
      if (activeJog.current) queueJog(direction, speed)
    }, 500)
  }

  const setSliderPoint = (point: 'a' | 'b') => {
    if (activeJog.current || stopInProgress.current) {
      stopJog(true)
      return
    }
    setPoint.mutate(point)
  }

  useEffect(() => {
    const pointerReleaseStop = () => stopJog()
    const safetyStop = () => stopJog()
    const pageHideStop = () => {
      if (!activeJog.current) return
      stopJog()
      navigator.sendBeacon('/api/v1/slider/emergency-stop')
    }
    const visibilityStop = () => {
      if (document.visibilityState === 'hidden') pageHideStop()
    }
    window.addEventListener('pointerup', pointerReleaseStop)
    window.addEventListener('pointercancel', pointerReleaseStop)
    window.addEventListener('blur', safetyStop)
    window.addEventListener('pagehide', pageHideStop)
    document.addEventListener('visibilitychange', visibilityStop)
    return () => {
      window.removeEventListener('pointerup', pointerReleaseStop)
      window.removeEventListener('pointercancel', pointerReleaseStop)
      window.removeEventListener('blur', safetyStop)
      window.removeEventListener('pagehide', pageHideStop)
      document.removeEventListener('visibilitychange', visibilityStop)
      clearJogHeartbeat()
      if (activeJog.current) navigator.sendBeacon('/api/v1/slider/emergency-stop')
    }
  }, [clearJogHeartbeat, stopJog])

  if (cameraLoading && !cameraStatus) return <CircularProgress />

  const cameraConnected = cameraStatus?.connected ?? false
  const sliderConnected = sliderStatus?.connected ?? false

  return (
    <Stack spacing={3}>
      <Typography variant="h5">Подключение оборудования</Typography>

      <Card>
        <CardContent>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2, alignItems: 'center' }}>
            <Chip label="1" color="primary" size="small" />
            <Typography variant="h6">Камера</Typography>
            <Chip
              label={cameraConnected ? 'Подключена' : 'Не подключена'}
              color={cameraConnected ? 'success' : 'default'}
              size="small"
            />
          </Stack>

          {cameraError && <Alert severity="error" sx={{ mb: 2 }}>{cameraError}</Alert>}

          {cameraConnected && cameraStatus && (
            <Box sx={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 1, mb: 2 }}>
              <Typography color="text.secondary">Модель</Typography>
              <Typography>{cameraStatus.model}</Typography>
              <Typography color="text.secondary">Serial</Typography>
              <Typography>{cameraStatus.serial}</Typography>
              <Typography color="text.secondary">Производитель</Typography>
              <Typography>{cameraStatus.vendor}</Typography>
              <Typography color="text.secondary">Интерфейс</Typography>
              <Typography>{cameraStatus.usb_speed}</Typography>
            </Box>
          )}

          {!cameraConnected && (
            <TextField
              label="Serial (опционально)"
              value={serial}
              onChange={(event) => setSerial(event.target.value)}
              placeholder="02524135"
              fullWidth
              sx={{ mb: 2 }}
            />
          )}

          <Stack direction="row" spacing={2}>
            <Button
              variant="contained"
              onClick={() => connectCamera.mutate()}
              disabled={cameraConnected || connectCamera.isPending}
            >
              Подключить
            </Button>
            <Button
              variant="outlined"
              onClick={() => disconnectCamera.mutate()}
              disabled={!cameraConnected || disconnectCamera.isPending}
            >
              Отключить
            </Button>
          </Stack>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2, alignItems: 'center', flexWrap: 'wrap' }}>
            <Chip label="2" color="primary" size="small" />
            <Typography variant="h6">Моторизованный слайдер</Typography>
            <Chip label="Опционально" variant="outlined" size="small" />
            <Chip
              label={sliderConnected ? 'Подключён' : 'Не подключён'}
              color={sliderConnected ? 'success' : 'default'}
              size="small"
            />
          </Stack>

          {!cameraConnected && (
            <Alert severity="info">Сначала подключите камеру. Слайдер можно пропустить.</Alert>
          )}

          {sliderError && (
            <Alert severity="error" sx={{ mb: 2 }}>{sliderError}</Alert>
          )}

          {!sliderConnected && (
            <Box sx={{ mt: 2, mb: cameraConnected ? 0 : 2 }}>
              <Button
                variant="outlined"
                color="error"
                onClick={() => {
                  void api.emergencyStopSlider().catch((err: Error) => setSliderError(err.message))
                }}
              >
                Аварийный стоп слайдера
              </Button>
            </Box>
          )}

          {cameraConnected && !sliderConnected && (
            <Stack spacing={2}>
              <Typography color="text.secondary">
                Включите мотор слайдера и закройте приложение YC Onion перед поиском.
              </Typography>
              <Box>
                <Button
                  variant="contained"
                  startIcon={scanSliders.isPending ? <CircularProgress size={18} /> : <SearchIcon />}
                  onClick={() => scanSliders.mutate()}
                  disabled={scanSliders.isPending}
                >
                  {scanSliders.isPending ? 'Ищу…' : 'Найти слайдер'}
                </Button>
              </Box>

              {devices?.length === 0 && (
                <Alert severity="warning">Совместимый YC Onion с сервисом FFE0 не найден.</Alert>
              )}

              {devices?.map((device) => (
                <Card key={device.identifier} variant="outlined">
                  <CardContent>
                    <Stack
                      direction={{ xs: 'column', sm: 'row' }}
                      spacing={2}
                      sx={{ alignItems: { sm: 'center' } }}
                    >
                      <BluetoothIcon color="primary" />
                      <Box sx={{ flexGrow: 1 }}>
                        <Typography sx={{ fontWeight: 600 }}>{device.name}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {device.local_name ?? 'Без рекламного имени'} · ID {device.device_id}
                          {device.rssi != null ? ` · ${device.rssi} dBm` : ''}
                        </Typography>
                      </Box>
                      <Button
                        variant="contained"
                        onClick={() => connectSlider.mutate(device.identifier)}
                        disabled={connectSlider.isPending}
                      >
                        Подключить
                      </Button>
                    </Stack>
                  </CardContent>
                </Card>
              ))}
            </Stack>
          )}

          {cameraConnected && sliderConnected && sliderStatus && (
            <SliderSetup
              status={sliderStatus}
              pointPending={setPoint.isPending}
              disconnectPending={disconnectSlider.isPending}
              jogActive={manualJogActive}
              stopping={sliderStopping}
              onStartJog={startJog}
              onStopJog={() => stopJog()}
              onEmergencyStop={() => stopJog(true)}
              onSetPoint={setSliderPoint}
              onDisconnect={() => disconnectSlider.mutate()}
            />
          )}
        </CardContent>
      </Card>
    </Stack>
  )
}

interface SliderSetupProps {
  status: SliderStatus
  pointPending: boolean
  disconnectPending: boolean
  jogActive: boolean
  stopping: boolean
  onStartJog: (direction: 'left' | 'right', speed: number) => void
  onStopJog: () => void
  onEmergencyStop: () => void
  onSetPoint: (point: 'a' | 'b') => void
  onDisconnect: () => void
}

function SliderSetup({
  status,
  pointPending,
  disconnectPending,
  jogActive,
  stopping,
  onStartJog,
  onStopJog,
  onEmergencyStop,
  onSetPoint,
  onDisconnect,
}: SliderSetupProps) {
  const [speedPercent, setSpeedPercent] = useState(DEFAULT_SLIDER_SPEED_PERCENT)
  const canSetB = status.point_a != null && status.coordinate != null && status.coordinate > status.point_a
  const speedCommand = sliderSpeedCommandForPercent(speedPercent)
  const movementReady = status.status_ready && !status.error && !stopping && speedCommand > 0

  return (
    <Stack spacing={2.5}>
      {status.low_battery && (
        <Alert severity="warning">
          Низкий заряд слайдера: {status.battery_percent}%. Перед съёмкой рекомендуется зарядить мотор.
        </Alert>
      )}
      {status.error && <Alert severity="warning">{status.error}</Alert>}
      {status.status_warning && (
        <Alert
          severity="info"
          variant="filled"
          sx={{
            position: 'fixed',
            top: 80,
            right: 24,
            zIndex: (theme) => theme.zIndex.snackbar,
            maxWidth: 440,
            boxShadow: 6,
          }}
        >
          {status.status_warning}
        </Alert>
      )}
      {stopping && (
        <Alert severity="info">Останавливаем слайдер и отбрасываем запоздавшие команды движения…</Alert>
      )}
      {!status.status_ready && (
        <Alert severity="info">
          Связь Bluetooth сохранена, но координата ещё не получена. Движение заблокировано; STOP доступен.
        </Alert>
      )}

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(4, minmax(0, 1fr))' },
          gap: 2,
        }}
      >
        <Box>
          <Typography variant="caption" color="text.secondary">Устройство</Typography>
          <Typography>{status.name}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary">ID</Typography>
          <Typography>{status.device_id}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary">Заряд</Typography>
          <Typography>{status.battery_percent != null ? `${status.battery_percent}%` : '—'}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary">Координата</Typography>
          <Typography>{status.coordinate ?? '—'}</Typography>
        </Box>
      </Box>

      <Divider />

      <Box>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }} gutterBottom>Настройка точек A и B</Typography>
        <Typography color="text.secondary">
          Если смотреть на мотор: A находится слева, B — справа. Удерживайте стрелку для движения,
          отпустите для остановки.
        </Typography>
      </Box>

      <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, px: 2, py: 1.25 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={{ xs: 0.75, sm: 2 }}
          sx={{ alignItems: { xs: 'stretch', sm: 'center' } }}
        >
          <Box sx={{ minWidth: { sm: 205 } }}>
            <Typography sx={{ fontWeight: 600 }}>Скорость перемещения</Typography>
            <Typography variant="caption" color="text.secondary">
              0% — стоп; опорные измерения: 20%, 50% и 100%
            </Typography>
          </Box>
          <Box sx={{ flexGrow: 1, minWidth: 0, px: 0.75 }}>
            <Slider
              size="small"
              aria-label="Скорость слайдера"
              value={speedPercent}
              min={0}
              max={100}
              step={1}
              marks={[
                { value: 0 },
                { value: 20 },
                { value: 50 },
                { value: 90 },
                { value: 100 },
              ]}
              valueLabelDisplay="auto"
              valueLabelFormat={(value) => `${value}%`}
              onChange={(_event, value) => setSpeedPercent(value as number)}
              disabled={status.jogging || jogActive || stopping}
              sx={{ display: 'block', my: 0.25 }}
            />
            <Stack direction="row" sx={{ justifyContent: 'space-between', mt: -0.25 }}>
              <Typography variant="caption" color="text.secondary">0%</Typography>
              <Typography variant="caption" color="text.secondary">100%</Typography>
            </Stack>
          </Box>
          <Chip
            label={`${speedPercent}%`}
            size="small"
            color="primary"
            variant="outlined"
            sx={{ alignSelf: { xs: 'flex-end', sm: 'center' }, minWidth: 60 }}
          />
        </Stack>
      </Box>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <Button
          fullWidth
          variant="outlined"
          size="large"
          startIcon={<ChevronLeftIcon />}
          onPointerDown={(event) => {
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            onStartJog('left', speedCommand)
          }}
          onPointerUp={() => onStopJog()}
          onPointerCancel={() => onStopJog()}
          onLostPointerCapture={() => onStopJog()}
          onContextMenu={(event) => event.preventDefault()}
          disabled={!movementReady}
          sx={{ minHeight: 88, touchAction: 'none', fontSize: 18 }}
        >
          Влево
        </Button>
        <Button
          fullWidth
          variant="outlined"
          size="large"
          endIcon={<ChevronRightIcon />}
          onPointerDown={(event) => {
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            onStartJog('right', speedCommand)
          }}
          onPointerUp={() => onStopJog()}
          onPointerCancel={() => onStopJog()}
          onLostPointerCapture={() => onStopJog()}
          onContextMenu={(event) => event.preventDefault()}
          disabled={!movementReady}
          sx={{ minHeight: 88, touchAction: 'none', fontSize: 18 }}
        >
          Вправо
        </Button>
      </Stack>

      <Button
        variant="contained"
        color="error"
        size="large"
        onClick={onEmergencyStop}
        sx={{ minHeight: 56, fontWeight: 700 }}
      >
        СТОП
      </Button>

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
          gap: 2,
        }}
      >
        <Button
          variant={status.point_a == null ? 'contained' : 'outlined'}
          onClick={() => onSetPoint('a')}
          disabled={status.coordinate == null || pointPending || status.jogging || jogActive || stopping}
        >
          {status.point_a == null ? 'Установить точку A' : `A = ${status.point_a}`}
        </Button>
        <Button
          variant={status.point_a != null && status.point_b == null ? 'contained' : 'outlined'}
          onClick={() => onSetPoint('b')}
          disabled={!canSetB || pointPending || status.jogging || jogActive || stopping}
        >
          {status.point_b == null ? 'Установить точку B' : `B = ${status.point_b}`}
        </Button>
      </Box>

      {status.points_ready ? (
        <Alert severity="success">Точки A и B установлены. Слайдер готов к настройке прохода.</Alert>
      ) : status.point_a == null ? (
        <Alert severity="info">Переместите каретку к левой границе и установите точку A.</Alert>
      ) : (
        <Alert severity="info">Переместите каретку правее A и установите точку B.</Alert>
      )}

      <Box>
        <Button variant="outlined" color="inherit" onClick={onDisconnect} disabled={disconnectPending}>
          Отключить слайдер
        </Button>
      </Box>
    </Stack>
  )
}
