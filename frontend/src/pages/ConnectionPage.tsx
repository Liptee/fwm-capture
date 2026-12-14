import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSessionState } from '../hooks/useSessionState'
import { api } from '../api/client'
import { ZifonConnection } from '../components/ZifonConnection'

export function ConnectionPage() {
  const queryClient = useQueryClient()
  const [serial, setSerial] = useSessionState('connection', 'serial', '')
  const [error, setError] = useState<string | null>(null)

  const { data: status, isLoading } = useQuery({
    queryKey: ['camera-status'],
    queryFn: api.getCameraStatus,
    refetchInterval: 2000,
  })

  const connect = useMutation({
    mutationFn: () => api.connectCamera(serial.trim() || undefined),
    onSuccess: () => {
      setError(null)
      queryClient.invalidateQueries({ queryKey: ['camera-status'] })
    },
    onError: (err: Error) => setError(err.message),
  })

  const disconnect = useMutation({
    mutationFn: api.disconnectCamera,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['camera-status'] }),
    onError: (err: Error) => setError(err.message),
  })

  const connected = status?.connected ?? false

  return (
    <Stack spacing={3}>
      <Typography variant="h5">Подключение оборудования</Typography>

      {error && <Alert severity="error">{error}</Alert>}
      {status?.dark_current_active && <Alert severity="info">Камера снимает тёмный ток. Перед отключением завершите или отмените съёмку на вкладке «Темновые токи».</Alert>}

      <Card>
        <CardContent>
          {isLoading && !status && <CircularProgress size={20} aria-label="Загрузка состояния камеры" />}
          <Stack direction="row" spacing={2} sx={{ mb: 2, alignItems: 'center' }}>
            <Typography variant="subtitle1">Камера</Typography>
            <Chip
              label={connected ? 'Подключена' : 'Не подключена'}
              color={connected ? 'success' : 'default'}
            />
          </Stack>

          {connected && status && (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '140px minmax(0, 1fr)' }, gap: 1, mb: 2 }}>
              <Typography color="text.secondary">Модель</Typography>
              <Typography>{status.model}</Typography>
              <Typography color="text.secondary">Serial</Typography>
              <Typography>{status.serial}</Typography>
              <Typography color="text.secondary">Производитель</Typography>
              <Typography>{status.vendor}</Typography>
              <Typography color="text.secondary">Интерфейс</Typography>
              <Typography>{status.usb_speed}</Typography>
            </Box>
          )}

          {!connected && (
            <TextField
              label="Serial (опционально)"
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
              placeholder="02524135"
              fullWidth
              sx={{ mb: 2 }}
            />
          )}

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <Button
              variant="contained"
              onClick={() => connect.mutate()}
              disabled={isLoading || connected || connect.isPending}
            >
              Подключить
            </Button>
            <Button
              variant="outlined"
              onClick={() => disconnect.mutate()}
              disabled={!connected || !!status?.dark_current_active || disconnect.isPending}
            >
              Отключить
            </Button>
          </Stack>
        </CardContent>
      </Card>
      <ZifonConnection />
    </Stack>
  )
}
