import { Suspense, lazy } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './contexts/AuthContext'
import { AppShell } from './components/layout/AppShell'
import { Skeleton } from './components/ui/Skeleton'
import { ErrorBoundary } from './components/ui/ErrorBoundary'
import { useLanguage } from './i18n/LanguageContext'

// Login/Register stay eager: they are the entry point for logged-out users.
// Every other page is lazy-loaded.
import Login from './pages/Login'
import Register from './pages/Register'

const ForgotPassword = lazy(() => import('./pages/ForgotPassword'))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))
const AcceptInvite = lazy(() => import('./pages/AcceptInvite'))
const Onboarding = lazy(() => import('./pages/Onboarding'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Products = lazy(() => import('./pages/Products'))
const Customers = lazy(() => import('./pages/Customers'))
const Orders = lazy(() => import('./pages/Orders'))
const OrderDetail = lazy(() => import('./pages/OrderDetail'))
const Finance = lazy(() => import('./pages/Finance'))
const Reconciliation = lazy(() => import('./pages/Reconciliation'))
const Analytics = lazy(() => import('./pages/Analytics'))
const Integrations = lazy(() => import('./pages/Integrations'))
const Shipping = lazy(() => import('./pages/Shipping'))
const Automation = lazy(() => import('./pages/Automation'))
const Returns = lazy(() => import('./pages/Returns'))
const Billing = lazy(() => import('./pages/Billing'))
const Members = lazy(() => import('./pages/Members'))
const Settings = lazy(() => import('./pages/Settings'))
const NotFound = lazy(() => import('./pages/NotFound'))

function PageFallback() {
  const { t } = useLanguage()
  return (
    <div className="animate-rise space-y-4 p-6" aria-label={t('a11y.loadingPage')}>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-64 w-full" />
    </div>
  )
}

function FullPageLoading() {
  const { t } = useLanguage()
  return (
    <div className="flex min-h-dvh items-center justify-center bg-slate-50 dark:bg-ink-950">
      <div className="w-full max-w-md space-y-3 px-6" aria-label={t('common.loading')}>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  )
}

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <FullPageLoading />
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />
  return children
}

function PublicRoute({ children }) {
  const { user, loading } = useAuth()
  if (loading) return <FullPageLoading />
  if (user) return <Navigate to="/" replace />
  return children
}

// Users with no workspace must complete onboarding before the app shell;
// users who already belong to a workspace go straight to the dashboard.
function RequireWorkspace({ children }) {
  const { user, workspaces, loading } = useAuth()
  const location = useLocation()
  if (loading) return <FullPageLoading />
  if (user && workspaces.length === 0 && location.pathname !== '/onboarding') {
    return <Navigate to="/onboarding" replace />
  }
  return children
}

export default function App() {
  // UX-02: a failed lazy chunk or render error inside the routes shows the
  // boundary card instead of whitescreening the app.
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageFallback />}>
        <Routes>
        <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
        <Route path="/register" element={<PublicRoute><Register /></PublicRoute>} />
        <Route path="/forgot-password" element={<PublicRoute><ForgotPassword /></PublicRoute>} />
        <Route path="/reset-password" element={<PublicRoute><ResetPassword /></PublicRoute>} />
        {/* Invite-accept: signed-in only, but outside RequireWorkspace — a
            new invitee may not belong to any workspace yet. */}
        <Route
          path="/invite/:token"
          element={
            <ProtectedRoute>
              <AcceptInvite />
            </ProtectedRoute>
          }
        />
        <Route
          path="/onboarding"
          element={
            <ProtectedRoute>
              <Onboarding />
            </ProtectedRoute>
          }
        />
        <Route
          element={
            <ProtectedRoute>
              <RequireWorkspace>
                <AppShell />
              </RequireWorkspace>
            </ProtectedRoute>
          }
        >
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/products" element={<Products />} />
          <Route path="/customers" element={<Customers />} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/orders/:id" element={<OrderDetail />} />
          <Route path="/finance" element={<Finance />} />
          <Route path="/reconciliation" element={<Reconciliation />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/integrations" element={<Integrations />} />
          <Route path="/shipping" element={<Shipping />} />
          <Route path="/automation" element={<Automation />} />
          <Route path="/returns" element={<Returns />} />
          <Route path="/team" element={<Members />} />
          <Route path="/billing" element={<Billing />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
        {/* UX-19: unknown routes render a real 404 page, not a silent
            redirect to the dashboard. */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
    </ErrorBoundary>
  )
}
