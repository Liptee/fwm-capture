import CameraAltIcon from '@mui/icons-material/CameraAlt'
import BuildIcon from '@mui/icons-material/Build'
import VisibilityIcon from '@mui/icons-material/Visibility'
import TuneIcon from '@mui/icons-material/Tune'
import Brightness3Icon from '@mui/icons-material/Brightness3'
import LinkIcon from '@mui/icons-material/Link'
import {
  AppBar,
  Box,
  Chip,
  Container,
  Tab,
  Tabs,
  Toolbar,
  Typography,
} from '@mui/material'
import { useQuery } from '@tanstack/react-query'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api/client'

const tabs = [
  { path: '/connection', label: 'Подключение', icon: <LinkIcon fontSize="small" /> },
  { path: '/calibration', label: 'Калибровка', icon: <TuneIcon fontSize="small" /> },
  { path: '/capture', label: 'Съёмка', icon: <CameraAltIcon fontSize="small" /> },
  { path: '/dark-current', label: 'Темновые токи', icon: <Brightness3Icon fontSize="small" /> },
  { path: '/build', label: 'Сборка HSI', icon: <BuildIcon fontSize="small" /> },
  { path: '/viewer', label: 'Просмотр', icon: <VisibilityIcon fontSize="small" /> },
]

export function Layout() {
  const location = useLocation()
  const navigate = useNavigate()
  const current = tabs.findIndex((t) => location.pathname.startsWith(t.path))

  const { data: status } = useQuery({
    queryKey: ['camera-status'],
    queryFn: api.getCameraStatus,
    refetchInterval: 2000,
  })

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <AppBar position="sticky" color="transparent" elevation={0} sx={{ bgcolor: 'background.default', borderBottom: 1, borderColor: 'divider' }}>
        <Toolbar sx={{ gap: 1, flexWrap: 'wrap', py: 1 }}>
          <Typography variant="h6" sx={{ flexGrow: 1, fontWeight: 700 }}>
            HSI System
          </Typography>
          {status?.connected && (
            <Chip size="small" label="Камера подключена" color="success" sx={{ mr: 1 }} />
          )}
          {status?.preview_active && (
            <Chip size="small" label="Preview" color="info" sx={{ mr: 1 }} />
          )}
          {status?.dark_current_active && <Chip size="small" label="Съёмка тёмного тока" color="warning" />}
          {status?.recording_active && (
            <Chip size="small" label="Запись" color="warning" />
          )}
        </Toolbar>
        <Container maxWidth="lg">
          <Tabs
            value={current === -1 ? 0 : current}
            onChange={(_, v) => navigate(tabs[v].path)}
            variant="scrollable"
            scrollButtons="auto"
          >
            {tabs.map((tab) => (
              <Tab
                key={tab.path}
                label={tab.label}
                icon={tab.icon}
                iconPosition="start"
                component={Link}
                to={tab.path}
              />
            ))}
          </Tabs>
        </Container>
      </AppBar>
      <Container maxWidth="lg" sx={{ py: 3 }}>
        <Outlet />
      </Container>
    </Box>
  )
}
