import { Loader2 } from 'lucide-react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { ToastProvider } from './components/Toast'
import { AuthProvider, useAuth } from './lib/auth'
import Accounts from './pages/Accounts'
import Crypto from './pages/Crypto'
import Dashboard from './pages/Dashboard'
import Database from './pages/Database'
import Health from './pages/Health'
import Login from './pages/Login'
import Logs from './pages/Logs'
import Moderation from './pages/Moderation'
import PostDetail from './pages/PostDetail'
import Posts from './pages/Posts'
import Promos from './pages/Promos'
import Purchases from './pages/Purchases'
import Redeems from './pages/Redeems'
import Stripe from './pages/Stripe'
import TableBrowser from './pages/TableBrowser'
import Verifications from './pages/Verifications'

function Gate() {
  const { state } = useAuth()

  if (state === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-ink-2" aria-label="Loading" />
      </div>
    )
  }
  if (state === 'signedOut') return <Login />

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="moderation" element={<Moderation />} />
        <Route path="moderation/accounts" element={<Accounts />} />
        <Route path="logs" element={<Logs />} />
        <Route path="health" element={<Health />} />
        <Route path="review/verifications" element={<Verifications />} />
        <Route path="review/promos" element={<Promos />} />
        <Route path="review/posts" element={<Posts />} />
        <Route path="review/posts/:id" element={<PostDetail />} />
        <Route path="review/purchases" element={<Purchases />} />
        <Route path="review/stripe" element={<Stripe />} />
        <Route path="review/crypto" element={<Crypto />} />
        <Route path="review/redeems" element={<Redeems />} />
        <Route path="db" element={<Database />} />
        <Route path="db/table/:name" element={<TableBrowser />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Gate />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  )
}
