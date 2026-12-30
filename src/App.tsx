import { Suspense, useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { AppShell, ROLE_NAV_ITEMS } from './components/layout/AppShell';
import { OfflineIndicator } from './components/layout/OfflineIndicator';
import { PanelErrorBoundary, lazyWithRetry } from './components/common/ChunkErrorBoundary';
import { GlobalRequestProgressBar } from './components/common/ActionProgressBar';
import { LoginPage } from './pages/LoginPage';
import { ROLE_HOME_PATHS } from './types/domain';

const RoleDashboard = lazyWithRetry(() =>
  import('./pages/RoleDashboard').then((m) => ({ default: m.RoleDashboard }))
);
const ChangePasswordModal = lazyWithRetry(() =>
  import('./components/auth/ChangePasswordModal').then((m) => ({ default: m.ChangePasswordModal }))
);
const ForcePasswordChangePage = lazyWithRetry(() =>
  import('./components/auth/ForcePasswordChangePage').then((m) => ({
    default: m.ForcePasswordChangePage,
  }))
);
const PublicResultsPage = lazyWithRetry(() =>
  import('./pages/PublicResultsPage').then((m) => ({ default: m.PublicResultsPage }))
);

function resolveNavFromHash(hashValue: string, userRole: string): string | null {
  const path = hashValue.replace(/^#/, '') || '/';
  if (path === '/' || path === '/dashboard' || Object.values(ROLE_HOME_PATHS).includes(path)) {
    return 'overview';
  }
  const matched = ROLE_NAV_ITEMS.find((item) => item.path === path);
  if (!matched) return null;
  if (!matched.roles.includes(userRole as never)) return null;
  return matched.id;
}

function PortalRouter() {
  const { user, loading, error, logout, refreshBootstrap, updateUser } = useAuth();
  const [activeNav, setActiveNav] = useState('overview');
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [routeWarning, setRouteWarning] = useState<string | null>(null);
  const [publicResultsOpen, setPublicResultsOpen] = useState(
    () => window.location.hash.startsWith('#/results-lookup')
  );

  const openPublicResults = useCallback(() => {
    setPublicResultsOpen(true);
    window.location.hash = '#/results-lookup';
  }, []);

  const backToLogin = useCallback(() => {
    setPublicResultsOpen(false);
    window.location.hash = '#/login';
  }, []);

  const navigateToNav = useCallback(
    (navId: string) => {
      if (!user) return;
      const item = ROLE_NAV_ITEMS.find((n) => n.id === navId);
      if (!item || !item.roles.includes(user.role)) {
        setRouteWarning('Access denied: You do not have permission to view that section.');
        setActiveNav('overview');
        window.location.hash = `#${ROLE_HOME_PATHS[user.role]}`;
        return;
      }
      setRouteWarning(null);
      setActiveNav(navId);
      const nextHash = navId === 'overview' ? ROLE_HOME_PATHS[user.role] : item.path;
      window.location.hash = `#${nextHash}`;
    },
    [user]
  );

  // Keep unauthenticated public results lookup route synced with hash changes
  useEffect(() => {
    const onHashChange = () => {
      if (!user) {
        setPublicResultsOpen(window.location.hash.startsWith('#/results-lookup'));
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [user]);

  // Role-based redirection & protected hash route enforcement
  useEffect(() => {
    if (loading) return;
    if (!user) {
      if (window.location.hash.startsWith('#/results-lookup')) {
        setPublicResultsOpen(true);
        return;
      }
      setPublicResultsOpen(false);
      window.location.hash = '#/login';
      return;
    }
    if (user.must_change_password) {
      window.location.hash = '#/change-password';
      return;
    }

    const syncHash = () => {
      const currentHash = window.location.hash;
      const homePath = ROLE_HOME_PATHS[user.role];
      if (!currentHash || currentHash === '#/login' || currentHash === '#/change-password') {
        window.location.hash = `#${homePath}`;
        setActiveNav('overview');
        return;
      }
      // Block cross-role home URLs (e.g. teacher navigating to #/admin/dashboard)
      const cleanPath = currentHash.replace(/^#/, '');
      const otherRoleHome = Object.entries(ROLE_HOME_PATHS).find(
        ([roleKey, path]) => path === cleanPath && roleKey !== user.role
      );
      if (otherRoleHome) {
        setRouteWarning('Access denied: Redirected to your authorized role dashboard.');
        window.location.hash = `#${homePath}`;
        setActiveNav('overview');
        return;
      }

      const resolved = resolveNavFromHash(currentHash, user.role);
      if (!resolved) {
        setRouteWarning('Access denied or unknown route: Redirected to your authorized dashboard.');
        window.location.hash = `#${homePath}`;
        setActiveNav('overview');
        return;
      }
      setActiveNav(resolved);
    };

    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, [user]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-sm text-slate-700">
          Initializing District Sargodha Examination Portal...
        </div>
      </div>
    );
  }

  if (error && !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-xl p-6 text-center space-y-4">
          <h1 className="text-base font-semibold text-slate-900">Server Connection Unavailable</h1>
          <p className="text-sm text-red-700">{error}</p>
          <button
            type="button"
            onClick={refreshBootstrap}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0F294A] text-sm font-medium text-white hover:bg-[#1a3d6b]"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!user) {
    if (publicResultsOpen) {
      return (
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">
              Loading Student Result Lookup Portal...
            </div>
          }
        >
          <PublicResultsPage onBackToLogin={backToLogin} />
        </Suspense>
      );
    }
    return <LoginPage onOpenPublicResults={openPublicResults} />;
  }

  if (user.must_change_password) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">
            Loading password security screen...
          </div>
        }
      >
        <ForcePasswordChangePage
          user={user}
          onPasswordUpdated={(updated) => {
            updateUser(updated);
            setBannerMessage('Password updated successfully. Your account is now active.');
          }}
          onLogout={logout}
        />
      </Suspense>
    );
  }

  return (
    <>
      <AppShell
        user={user}
        activeNav={activeNav}
        onSelectNav={navigateToNav}
        onOpenPasswordModal={() => setPasswordModalOpen(true)}
        onLogout={logout}
      >
        {routeWarning ? (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-center justify-between">
            <span>{routeWarning}</span>
            <button
              type="button"
              onClick={() => setRouteWarning(null)}
              className="text-xs font-medium text-amber-800 hover:underline ml-4"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {bannerMessage ? (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex items-center justify-between">
            <span>{bannerMessage}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="text-xs font-medium text-emerald-800 hover:underline ml-4"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        <PanelErrorBoundary title="Dashboard section could not be loaded">
          <Suspense
            fallback={
              <div className="space-y-4 animate-pulse" aria-busy="true">
                <div className="h-24 rounded-xl bg-white border border-slate-200" />
                <div className="h-48 rounded-xl bg-white border border-slate-200" />
              </div>
            }
          >
            <RoleDashboard user={user} activeNav={activeNav} onSelectNav={navigateToNav} />
          </Suspense>
        </PanelErrorBoundary>
      </AppShell>

      {passwordModalOpen ? (
        <Suspense fallback={null}>
          <ChangePasswordModal
            open={passwordModalOpen}
            onClose={() => setPasswordModalOpen(false)}
            onSuccess={() => setBannerMessage('Account password updated successfully.')}
          />
        </Suspense>
      ) : null}
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <GlobalRequestProgressBar />
      <PortalRouter />
      <OfflineIndicator />
    </AuthProvider>
  );
}
