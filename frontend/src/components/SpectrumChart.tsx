import { Box, Typography } from '@mui/material'

export function SpectrumChart({ x, series, xLabel = 'Длина волны, нм', title }: {
  x: number[]
  series: Array<{ label: string; values: number[]; color: string }>
  xLabel?: string
  title: string
}) {
  if (x.length < 2) return null
  const values = series.flatMap((item) => item.values).filter(Number.isFinite)
  const low = Math.min(...values), high = Math.max(...values)
  const span = high - low || 1
  const xLow = Math.min(...x), xSpan = Math.max(...x) - xLow || 1
  const points = (y: number[]) => y.map((value, index) =>
    `${48 + (x[index] - xLow) / xSpan * 504},${164 - (value - low) / span * 140}`,
  ).join(' ')
  return <Box>
    <svg viewBox="0 0 600 204" role="img" aria-label={title} style={{ width: '100%', display: 'block' }}>
      <title>{title}</title>
      <path d="M48 20 V164 H552" fill="none" stroke="#64748b" />
      {[0, 0.5, 1].map((fraction) => <g key={fraction}>
        <line x1="48" x2="552" y1={164 - fraction * 140} y2={164 - fraction * 140} stroke="#334155" strokeDasharray="3 4" />
        <text x="42" y={168 - fraction * 140} textAnchor="end" fill="#94a3b8" fontSize="11">{(low + fraction * span).toFixed(span > 10 ? 0 : 2)}</text>
        <text x={48 + fraction * 504} y="181" textAnchor="middle" fill="#94a3b8" fontSize="11">{(xLow + fraction * xSpan).toFixed(0)}</text>
      </g>)}
      {series.map((item) => <polyline key={item.label} points={points(item.values)} fill="none" stroke={item.color} strokeWidth="2" />)}
      <text x="300" y="200" textAnchor="middle" fill="#94a3b8" fontSize="11">{xLabel}</text>
    </svg>
    <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
      {series.map((item) => <Typography key={item.label} variant="caption" sx={{ color: item.color }}>● {item.label}</Typography>)}
    </Box>
  </Box>
}
