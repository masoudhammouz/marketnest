import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api, tokenStore, type Role, type SessionUser } from './api';

interface Session {
  token: string;
  user: SessionUser;
}

interface AuthState {
  user: SessionUser | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<SessionUser>;
  registerCustomer: (input: { email: string; password: string; fullName: string }) => Promise<SessionUser>;
  registerMerchant: (input: { email: string; password: string; fullName: string; storeName: string; currency: string }) => Promise<SessionUser>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  const logout = useCallback(() => {
    tokenStore.clear();
    setUser(null);
  }, []);

  // On page load, turn a saved token back into a user (or drop it if it expired / was suspended)
  useEffect(() => {
    if (!tokenStore.get()) return setReady(true);
    api<{ user: SessionUser }>('/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => tokenStore.clear())
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    window.addEventListener('marketnest:logout', logout);
    return () => window.removeEventListener('marketnest:logout', logout);
  }, [logout]);

  const start = (s: Session) => {
    tokenStore.set(s.token);
    setUser(s.user);
    return s.user;
  };

  const value: AuthState = {
    user,
    ready,
    logout,
    login: async (email, password) => start(await api<Session>('/auth/login', { method: 'POST', body: { email, password } })),
    registerCustomer: async (input) => start(await api<Session>('/auth/register', { method: 'POST', body: input })),
    registerMerchant: async (input) => start(await api<Session>('/auth/register-merchant', { method: 'POST', body: input })),
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

export const homeFor = (role: Role) => (role === 'admin' ? '/admin' : role === 'merchant' ? '/merchant' : '/');

/** Route guard. The backend checks roles on every request anyway; this only keeps the UI honest. */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <p className="muted">Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;
  return <>{children}</>;
}
