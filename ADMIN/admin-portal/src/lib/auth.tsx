import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, UNAUTHORIZED_EVENT, authApi, tokenStore, type AdminUser } from './api'

type AuthState = 'loading' | 'signedOut' | 'ready'

interface AuthContextValue {
  state: AuthState
  user: AdminUser | null
  needsCode: boolean
  login: (email: string, password: string, code?: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(tokenStore.get() ? 'loading' : 'signedOut')
  const [user, setUser] = useState<AdminUser | null>(null)
  const [needsCode, setNeedsCode] = useState(false)

  const logout = useCallback(() => {
    tokenStore.clear()
    setUser(null)
    setNeedsCode(false)
    setState('signedOut')
  }, [])

  useEffect(() => {
    if (!tokenStore.get()) return
    authApi
      .me()
      .then(({ user: me }) => {
        setUser(me)
        setState('ready')
      })
      .catch(() => logout())
  }, [logout])

  useEffect(() => {
    window.addEventListener(UNAUTHORIZED_EVENT, logout)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, logout)
  }, [logout])

  const login = useCallback(async (email: string, password: string, code?: string) => {
    const result = await authApi.login(email, password, code)
    if (result.requiresTOTP) {
      setNeedsCode(true)
      return
    }
    if (!result.token || !result.user) throw new ApiError('Login did not return a session', 500)
    tokenStore.set(result.token)
    setUser(result.user)
    setNeedsCode(false)
    setState('ready')
  }, [])

  const value = useMemo(() => ({ state, user, needsCode, login, logout }), [state, user, needsCode, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
