import { LogOut, ShieldCheck } from 'lucide-react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../lib/auth'

export const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/moderation', label: 'Moderation', end: true },
  { to: '/moderation/accounts', label: 'Accounts' },
  { to: '/logs', label: 'Logs' },
  { to: '/health', label: 'Health' },
  { to: '/review/verifications', label: 'ID Review' },
  { to: '/review/promos', label: 'Ads' },
  { to: '/review/posts', label: 'Posts' },
  { to: '/review/purchases', label: 'Purchases' },
  { to: '/review/stripe', label: 'Stripe' },
  { to: '/review/crypto', label: 'Crypto' },
  { to: '/review/redeems', label: 'Redeems' },
  { to: '/db', label: 'Database' },
]

const link = ({ isActive }: { isActive: boolean }) =>
  `whitespace-nowrap border-b-2 px-3.5 py-4 text-sm transition-colors ${
    isActive ? 'border-accent text-accent' : 'border-transparent text-ink-2 hover:text-ink'
  }`

export default function Layout() {
  const { user, logout } = useAuth()

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 flex h-14 items-center gap-6 border-b border-line bg-surface px-6">
        <div className="flex shrink-0 items-center gap-2 font-bold text-accent">
          <ShieldCheck className="h-5 w-5" /> Admin
        </div>
        <nav className="flex min-w-0 flex-1 items-center overflow-x-auto" aria-label="Main">
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={link}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-4 text-sm text-ink-2">
          <span className="hidden sm:inline">{user?.username}</span>
          <button onClick={logout} className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 hover:border-bad hover:text-bad">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-[1400px] px-6 py-7">
        <Outlet />
      </main>
    </div>
  )
}
