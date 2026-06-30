import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { BuildPage } from './pages/BuildPage'
import { CapturePage } from './pages/CapturePage'
import { ConnectionPage } from './pages/ConnectionPage'
import { ViewerPage } from './pages/ViewerPage'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        <Route index element={<Navigate to="connection" replace />} />
        <Route path="connection" element={<ConnectionPage />} />
        <Route path="capture" element={<CapturePage />} />
        <Route path="build" element={<BuildPage />} />
        <Route path="viewer" element={<ViewerPage />} />
        <Route path="stream" element={<Navigate to="/capture" replace />} />
      </Route>
    </Routes>
  )
}
