const API_BASE = import.meta.env.VITE_API_URL || ''
const TOKEN_KEY = 'admin_portal_token'
export const UNAUTHORIZED_EVENT = 'admin:unauthorized'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

export type Params = Record<string, string | number | boolean | null | undefined>

export function withQuery(path: string, params?: Params): string {
  if (!params) return path
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `${path}${path.includes('?') ? '&' : '?'}${text}` : path
}

async function request<T>(path: string, init: { method?: string; json?: unknown } = {}): Promise<T> {
  const token = tokenStore.get()
  const response = await fetch(`${API_BASE}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    throw new ApiError(body?.message || body?.error || response.statusText || 'Request failed', response.status)
  }
  return body as T
}

/** Calls the authenticated admin API. Paths are relative to /api/admin, e.g. api.get('/moderation'). */
export const api = {
  get: <T>(path: string, params?: Params) => request<T>(withQuery(`/api/admin${path}`, params)),
  post: <T>(path: string, json?: unknown) => request<T>(`/api/admin${path}`, { method: 'POST', json: json ?? {} }),
  put: <T>(path: string, json?: unknown) => request<T>(`/api/admin${path}`, { method: 'PUT', json: json ?? {} }),
  patch: <T>(path: string, json?: unknown) => request<T>(`/api/admin${path}`, { method: 'PATCH', json: json ?? {} }),
  delete: <T>(path: string) => request<T>(`/api/admin${path}`, { method: 'DELETE' }),
}

export interface AdminUser {
  id: string
  username: string
  email: string
}

export interface LoginResult {
  token?: string
  requiresTOTP?: boolean
  user?: AdminUser
}

export const authApi = {
  login: (email: string, password: string, code?: string) =>
    request<LoginResult>('/api/auth/login', { method: 'POST', json: { email, password, ...(code ? { code } : {}) } }),
  me: () => request<{ user: AdminUser }>('/api/auth/me'),
}
