import { useCallback, useEffect, useRef } from 'react'
import { api, wsStreamUrl } from '../api/client'
import { fpsFromMode } from '../constants/capture'
import type { Binning, Roi } from '../types/api'

function roiKey(roi: Roi | null | undefined): string {
  if (roi === null) return 'off'
  if (!roi) return 'full'
  return `${roi.x}:${roi.y}:${roi.width}:${roi.height}`
}

function binningKey(binning: Binning | undefined): string {
  if (!binning) return '1:1'
  return `${binning.horizontal}:${binning.vertical}`
}

export function usePreviewStream(
  enabled: boolean,
  options: {
    mode: string
    pixelFormat?: string
    exposureUs?: number
    gainDb?: number | null
    binning?: Binning
    roi?: Roi | null
  },
) {
  const imgRef = useRef<HTMLImageElement>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const roiToken = roiKey(options.roi)
  const binningToken = binningKey(options.binning)
  const exposureToken = String(options.exposureUs ?? '')
  const gainToken = String(options.gainDb ?? '')

  const connectWs = useCallback(() => {
    wsRef.current?.close()
    const ws = new WebSocket(wsStreamUrl())
    ws.binaryType = 'blob'
    ws.onmessage = (ev) => {
      if (ev.data instanceof Blob && imgRef.current) {
        const url = URL.createObjectURL(ev.data)
        const prev = imgRef.current.src
        imgRef.current.src = url
        if (prev.startsWith('blob:')) URL.revokeObjectURL(prev)
      }
    }
    wsRef.current = ws
  }, [])

  useEffect(() => {
    if (!enabled) {
      wsRef.current?.close()
      wsRef.current = null
      return
    }

    connectWs()
    return () => {
      wsRef.current?.close()
      wsRef.current = null
    }
  }, [enabled, connectWs])

  useEffect(() => {
    if (!enabled) {
      api.stopPreview().catch(() => undefined)
      return
    }

    let cancelled = false

    const syncPreview = async () => {
      try {
        await api.startPreview({
          mode: options.mode,
          pixel_format: options.pixelFormat ?? 'mono8',
          max_fps: fpsFromMode(options.mode),
          exposure_us: options.exposureUs,
          gain_db: options.gainDb,
          binning: options.binning,
          roi: options.roi ?? undefined,
        })
      } catch {
        if (!cancelled) {
          /* preview unavailable */
        }
      }
    }

    syncPreview()

    return () => {
      cancelled = true
    }
  }, [
    enabled,
    options.mode,
    options.pixelFormat,
    exposureToken,
    gainToken,
    roiToken,
    binningToken,
    options.exposureUs,
    options.gainDb,
    options.roi,
    options.binning,
  ])

  useEffect(() => {
    return () => {
      api.stopPreview().catch(() => undefined)
    }
  }, [])

  return imgRef
}
