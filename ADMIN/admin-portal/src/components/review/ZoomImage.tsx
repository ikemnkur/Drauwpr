import { useEffect, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '../ui'

const MIN_ZOOM = 1
const MAX_ZOOM = 4

/** Image viewer with +/- / reset buttons, wheel zoom and drag-to-pan (as on the legacy ID review page). */
export function ZoomImage({ title, src, alt }: { title: string; src: string | null; alt: string }) {
  const [zoom, setZoom] = useState(1)
  const [failed, setFailed] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  const clamp = (value: number) => Math.max(MIN_ZOOM, Math.min(value, MAX_ZOOM))

  // React's onWheel is passive, so it cannot stop the surrounding page from scrolling.
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      setZoom((current) => Math.max(MIN_ZOOM, Math.min(current + (event.deltaY < 0 ? 0.15 : -0.15), MAX_ZOOM)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [src])

  useEffect(() => {
    const stop = () => {
      drag.current = null
      setDragging(false)
    }
    window.addEventListener('mouseup', stop)
    return () => window.removeEventListener('mouseup', stop)
  }, [])

  if (!src) {
    return (
      <div className="rounded-card border border-line bg-surface-2 p-4">
        <h4 className="mb-1 font-semibold">{title}</h4>
        <p className="text-sm text-ink-2">No {title.toLowerCase()} found for this submission.</p>
      </div>
    )
  }

  const reset = () => {
    setZoom(1)
    if (stage.current) {
      stage.current.scrollLeft = 0
      stage.current.scrollTop = 0
    }
  }

  return (
    <div className="rounded-card border border-line bg-surface-2 p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <strong>{title}</strong>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" aria-label={`Zoom in ${title}`} onClick={() => setZoom((z) => clamp(z + 0.2))}>
            ＋
          </Button>
          <Button variant="outline" size="sm" aria-label={`Zoom out ${title}`} onClick={() => setZoom((z) => clamp(z - 0.2))}>
            －
          </Button>
          <Button variant="outline" size="sm" onClick={reset}>
            Reset
          </Button>
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-line px-3 py-1 text-xs font-semibold hover:border-accent"
          >
            Open full <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        </div>
      </div>
      <div
        ref={stage}
        onMouseDown={(event) => {
          const el = stage.current
          if (!el) return
          drag.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop }
          setDragging(true)
        }}
        onMouseMove={(event) => {
          const el = stage.current
          const start = drag.current
          if (!el || !start) return
          el.scrollLeft = start.left - (event.clientX - start.x)
          el.scrollTop = start.top - (event.clientY - start.y)
        }}
        className={`h-[420px] overflow-auto rounded-md border border-line bg-black ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      >
        {failed ? (
          <p className="p-4 text-sm text-bad">The image could not be loaded. Use “Open full” to try the link directly.</p>
        ) : (
          <img
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setFailed(true)}
            style={{ width: `${zoom * 100}%` }}
            className="block max-w-none select-none"
          />
        )}
      </div>
      <p className="mt-2 text-xs text-ink-2">Scroll to zoom and drag to pan.</p>
    </div>
  )
}
