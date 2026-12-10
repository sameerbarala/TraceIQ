import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, setCsrf } from "@/services/api";
import type { Me } from "@/types";

interface AuthState {
  me: Me | null; loading: boolean; expired: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, display_name: string, password: string) => Promise<void>;
  logout: () => Promise<void>; refresh: () => Promise<void>; can: (perm: string) => boolean;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const qc = useQueryClient();
  const apply = (m: Me | null) => { setMe(m); setCsrf(m?.csrf_token ?? ""); if (m) setExpired(false); };
  const refresh = useCallback(async () => {
    try { apply(await api<Me>("/api/auth/me")); } catch { apply(null); } finally { setLoading(false); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const h = () => { setMe((cur) => { if (cur) setExpired(true); return null; }); qc.clear(); };
    window.addEventListener("traceiq:unauthorized", h);
    return () => window.removeEventListener("traceiq:unauthorized", h);
  }, [qc]);
  const value: AuthState = {
    me, loading, expired, refresh,
    login: async (email, password) => apply(await api<Me>("/api/auth/login", { method: "POST", body: { email, password } })),
    register: async (email, display_name, password) => apply(await api<Me>("/api/auth/register", { method: "POST", body: { email, display_name, password } })),
    logout: async () => { try { await api("/api/auth/logout", { method: "POST" }); } finally { apply(null); qc.clear(); } },
    can: (p) => !!me?.permissions.includes(p),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
};
