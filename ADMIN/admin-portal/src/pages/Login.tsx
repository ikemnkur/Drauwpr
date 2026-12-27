import { useState, type FormEvent } from 'react'
import { Loader2, ShieldCheck } from 'lucide-react'
import { useAuth } from '../lib/auth'

export default function Login() {
  const { login, needsCode } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await login(email.trim(), password, needsCode ? code.trim() : undefined)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-card border border-line bg-surface p-6 shadow-xl">
        <div className="mb-5 flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-accent" />
          <h1 className="text-lg font-semibold">Drauwper Admin</h1>
        </div>
        <p className="mb-5 text-sm text-ink-2">Sign in with your Drauwper account. Access is limited to admin staff.</p>

        <div className="space-y-4">
          <label className="block text-sm">
            Email
            <input className="mt-1 w-full" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={needsCode} />
          </label>
          <label className="block text-sm">
            Password
            <input className="mt-1 w-full" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required disabled={needsCode} />
          </label>
          {needsCode && (
            <label className="block text-sm">
              Authenticator code
              <input className="mt-1 w-full" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" required />
            </label>
          )}
        </div>

        {error && (
          <p role="alert" className="mt-4 text-sm text-bad">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-md bg-accent px-4 py-2 font-semibold text-white hover:opacity-85 disabled:opacity-60"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {needsCode ? 'Verify' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}
