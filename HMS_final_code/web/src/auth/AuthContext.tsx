import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiClient } from '../api/client';

export type UserRole = 'ADMIN' | 'DOCTOR' | 'PHARMACY' | 'BILLING' | 'PATIENT' | (string & {});

export interface AuthUser {
  id: string | number;
  name?: string;
  email?: string;
  role: UserRole;
  patientId?: number;
  doctorId?: number;
}

interface LoginCredentials {
  email: string;
  password: string;
}

interface AuthContextValue {
  token: string | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  initializing: boolean;
  login: (credentials: LoginCredentials) => Promise<void>;
  logout: () => void;
  setAuth: (token: string, user: AuthUser) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const TOKEN_KEY = 'auth_token';
const USER_KEY = 'auth_user';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [initializing, setInitializing] = useState<boolean>(true);

  useEffect(() => {
    const storedToken = localStorage.getItem(TOKEN_KEY);
    const storedUser = localStorage.getItem(USER_KEY);
    if (storedToken && storedUser) {
      try {
        const parsedUser = JSON.parse(storedUser) as AuthUser;
        setToken(storedToken);
        setUser(parsedUser);
      } catch {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
      }
    }
    setInitializing(false);
  }, []);

  const setAuth = useCallback((nextToken: string, nextUser: AuthUser) => {
    setToken(nextToken);
    setUser(nextUser);
    localStorage.setItem(TOKEN_KEY, nextToken);
    localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
  }, []);

  const login = useCallback(async (credentials: LoginCredentials) => {
    const res = await apiClient.post('/auth/login', credentials);
    const { token: t, user: u } = res.data as { token: string; user: AuthUser };
    setAuth(t, u);
  }, [setAuth]);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }, []);

  // Enrich user profile from /me when token changes
  useEffect(() => {
    let cancelled = false;
    async function fetchMe() {
      if (!token) return;
      try {
        const res = await apiClient.get('/me');
        if (cancelled) return;
        const next: AuthUser = {
          id: (res.data?.id as any) ?? user?.id ?? '',
          role: (res.data?.role as any) ?? user?.role!,
          email: (res.data?.email as any) ?? user?.email,
          name: (res.data?.name as any) ?? user?.name,
          patientId: (res.data?.patientId as any) ?? user?.patientId,
          doctorId: (res.data?.doctorId as any) ?? user?.doctorId,
        };
        setUser(next);
        localStorage.setItem(USER_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
    }
    fetchMe();
    return () => { cancelled = true; };
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo<AuthContextValue>(() => ({
    token,
    user,
    isAuthenticated: Boolean(token && user),
    initializing,
    login,
    logout,
    setAuth,
  }), [token, user, initializing, login, logout, setAuth]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}


