import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiClient, setAuthToken } from '../services/apiClient';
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [bootstrap, setBootstrap] = useState<BootstrapStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshBootstrap = useCallback(async () => {
    try {
      setError(null);
      const status = await apiClient.getBootstrapStatus();
      setBootstrap(status);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach examination server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshBootstrap();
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
