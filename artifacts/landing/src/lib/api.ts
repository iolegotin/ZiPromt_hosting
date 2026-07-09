const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export async function apiFetch(path: string, options?: RequestInit) {
  const token = localStorage.getItem("pt_token");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options?.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${BASE}/api${path}`, { ...options, headers });
  return res;
}

export function saveToken(token: string) {
  localStorage.setItem("pt_token", token);
}

export function clearToken() {
  localStorage.removeItem("pt_token");
}

export function getToken() {
  return localStorage.getItem("pt_token");
}
