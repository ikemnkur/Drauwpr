import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type Params } from './api'
import { useToast } from '../components/Toast'

export interface ApiState<T> {
  data: T | null
  error: string | null
  loading: boolean
  reload: () => void
}

/**
 * Loads `GET /api/admin{path}` and reloads when the path or params change.
 * Pass `null` as the path to skip loading. `refreshMs` polls in the background.
 */
export function useApi<T>(path: string | null, params?: Params, refreshMs?: number): ApiState<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(path !== null)
  const [tick, setTick] = useState(0)
  const paramsKey = JSON.stringify(params ?? {})
  const requestId = useRef(0)

  useEffect(() => {
    if (path === null) return
    const id = ++requestId.current
    setLoading(true)
    api
      .get<T>(path, JSON.parse(paramsKey))
      .then((result) => {
        if (id !== requestId.current) return
        setData(result)
        setError(null)
      })
      .catch((err: unknown) => {
        if (id === requestId.current) setError(err instanceof Error ? err.message : 'Request failed')
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false)
      })
  }, [path, paramsKey, tick])

  useEffect(() => {
    if (!refreshMs || path === null) return
    const timer = window.setInterval(() => setTick((t) => t + 1), refreshMs)
    return () => window.clearInterval(timer)
  }, [refreshMs, path])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, loading, reload }
}

/**
 * Wraps a mutation: tracks `busy`, shows a toast on failure (and on success when `success` is given),
 * and returns the result, or `undefined` if it failed.
 */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>, success?: string | ((result: R) => string)) {
  const notify = useToast()
  const [busy, setBusy] = useState(false)

  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      setBusy(true)
      try {
        const result = await fn(...args)
        if (success) notify('success', typeof success === 'function' ? success(result) : success)
        return result
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Something went wrong')
        return undefined
      } finally {
        setBusy(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fn, notify],
  )

  return [run, busy] as const
}
