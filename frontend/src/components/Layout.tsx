import CameraAltIcon from '@mui/icons-material/CameraAlt'
import BuildIcon from '@mui/icons-material/Build'
import VisibilityIcon from '@mui/icons-material/Visibility'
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
  { path: '/capture', label: 'Съёмка', icon: <CameraAltIcon fontSize="small" /> },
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
      <AppBar
        position="sticky"
        elevation={0}
        sx={{
          bgcolor: 'rgba(15, 20, 25, 0.9)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          borderBottom: 1,
          borderColor: 'divider',
          boxShadow: '0 6px 20px rgba(0, 0, 0, 0.18)',
        }}
      >
        <Toolbar>
          <Typography variant="h6" sx={{ flexGrow: 1, fontWeight: 700 }}>
            HSI System
          </Typography>
          {status?.connected && (
            <Chip size="small" label="Камера подключена" color="success" sx={{ mr: 1 }} />
          )}
          {status?.preview_active && (
            <Chip size="small" label="Preview" color="info" sx={{ mr: 1 }} />
          )}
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
