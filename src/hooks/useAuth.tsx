import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiClient, getAuthToken, setAuthToken } from '../services/apiClient';
import type { AuthUser, BootstrapStatus } from '../types/domain';

interface AuthContextValue {
  user: AuthUser | null;
  bootstrap: BootstrapStatus | null;
  loading: boolean;
  error: string | null;
  refreshBootstrap: () => Promise<void>;
  login: (username: string, password: string, expectedRole?: AuthUser['role']) => Promise<void>;
  claimAdmin: (payload: {
    username: string;
    password: string;
    full_name: string;
    email: string;
    phone: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateUser: (updatedUser: AuthUser) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const BOOTSTRAP_READY_KEY = 'hed_sargodha_bootstrap_ready';

function hasBootstrapReadyHint(): boolean {
  try {
    return window.localStorage.getItem(BOOTSTRAP_READY_KEY) === '1';
  } catch {
    return false;
  }
}

function saveBootstrapReadyHint(ready: boolean): void {
  try {
    if (ready) {
      window.localStorage.setItem(BOOTSTRAP_READY_KEY, '1');
    } else {
      window.localStorage.removeItem(BOOTSTRAP_READY_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const initialReadyHint = hasBootstrapReadyHint();
  const hasStoredToken = Boolean(getAuthToken());
  const [user, setUser] = useState<AuthUser | null>(null);
  const [bootstrap, setBootstrap] = useState<BootstrapStatus | null>(() =>
    initialReadyHint
      ? {
          needsAdminSetup: false,
          backendMode: 'GAS_GOOGLE_SHEETS',
          gasConfigured: true,
          spreadsheetConfigured: true,
          worksheetCount: 28,
        }
      : null
  );
  const [loading, setLoading] = useState(!initialReadyHint || hasStoredToken);
  const [error, setError] = useState<string | null>(null);

  const refreshBootstrap = useCallback(async () => {
    try {
      setError(null);
      const status = await apiClient.getBootstrapStatus();
      setBootstrap(status);
      saveBootstrapReadyHint(!status.needsAdminSetup);
    } catch (err) {
      saveBootstrapReadyHint(false);
      setError(err instanceof Error ? err.message : 'Unable to reach examination server.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      const storedToken = getAuthToken();
      const onPublicResults =
        typeof window !== 'undefined' && window.location.hash.startsWith('#/results-lookup');
      const hasReadyHint = hasBootstrapReadyHint();

      if (storedToken) {
        const meTask = apiClient
          .me()
          .then((res) => {
            if (active) setUser(res.user);
          })
          .catch(() => {
            if (active) {
              setAuthToken(null);
              setUser(null);
            }
          });
        if (hasReadyHint) {
          // Verify bootstrap silently in the background so returning users render immediately after auth.me().
          void refreshBootstrap();
          await meTask;
        } else {
          await Promise.allSettled([refreshBootstrap(), meTask]);
        }
      } else if (onPublicResults || hasReadyHint) {
        // Do not block the login screen or public results lookup waiting on bootstrap status.
        void refreshBootstrap();
      } else {
        await refreshBootstrap();
      }
      if (active) setLoading(false);
    };
    void init();
    return () => {
      active = false;
    };
  }, [refreshBootstrap]);

  const login = useCallback(
    async (username: string, password: string, expectedRole?: AuthUser['role']) => {
      const res = await apiClient.login(username, password);
      if (expectedRole && res.user.role !== expectedRole) {
        setAuthToken(res.token);
        try {
          await apiClient.logout();
        } catch {
          // ignore cleanup failure
        } finally {
          setAuthToken(null);
        }
        throw new Error(
          'Selected role does not match this account. Please choose your assigned role under "Log in as".'
        );
      }
      setAuthToken(res.token);
      setUser(res.user);
    },
    []
  );

  const claimAdmin = useCallback(
    async (payload: { username: string; password: string; full_name: string; email: string; phone: string }) => {
      const res = await apiClient.claimAdmin(payload);
      setAuthToken(res.token);
      setUser(res.user);
      await refreshBootstrap();
    },
    [refreshBootstrap]
  );

  const logout = useCallback(async () => {
    try {
      await apiClient.logout();
    } catch {
      // Clear local session regardless of network error
    } finally {
      setAuthToken(null);
      setUser(null);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const res = await apiClient.me();
    setUser(res.user);
  }, []);

  const updateUser = useCallback((updatedUser: AuthUser) => {
    setUser(updatedUser);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        bootstrap,
        loading,
        error,
        refreshBootstrap,
        login,
        claimAdmin,
        logout,
        refreshUser,
        updateUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
