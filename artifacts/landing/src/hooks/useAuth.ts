import { useState, useEffect, useCallback } from "react";
import { apiFetch, saveToken, clearToken, getToken } from "@/lib/api";

export interface AuthUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  translationsUsed: number;
  translationsLimit: number;
  subscriptionStatus: "free" | "active" | "expired";
  subscriptionExpiresAt: string | null;
  autoRenew: boolean;
  isAdmin?: boolean;
  emailVerified?: boolean;
  referralCode: string | null;
  pointsBalance: number;
}

export function useAuth() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const fetchMe = useCallback(async () => {
    if (!getToken()) { setIsLoading(false); return; }
    try {
      const res = await apiFetch("/auth/me");
      if (res.ok) {
        const data = await res.json();
        setUser(data.user);
      } else {
        clearToken();
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => { fetchMe(); }, [fetchMe]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiFetch("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Ошибка входа");
    saveToken(data.token);
    setUser(data.user);
    return data.user as AuthUser;
  }, []);

  const register = useCallback(async (email: string, password: string, firstName?: string, refCode?: string) => {
    const res = await apiFetch("/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, firstName, ref: refCode }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Ошибка регистрации");
    saveToken(data.token);
    setUser(data.user);
    return data.user as AuthUser;
  }, []);

  const logout = useCallback(() => {
    clearToken();
    setUser(null);
  }, []);

  return { user, isLoading, isAuthenticated: !!user, login, register, logout, refetch: fetchMe };
}
