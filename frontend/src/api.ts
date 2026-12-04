export type Role = 'customer' | 'merchant' | 'admin';

export interface SessionUser {
  id: number;
  email: string;
  fullName: string;
  role: Role;
  tenantId: number | null;
}

export interface Page<T> {
  items: T[];
  nextAfter: number | null;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const TOKEN_KEY = 'marketnest.token';
export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

/** fetch wrapper: adds the JWT, parses JSON, turns error responses into ApiError. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 || data.error === 'suspended') window.dispatchEvent(new Event('marketnest:logout'));
    const detail = data.issues?.map((i: { path: string[]; message: string }) => `${i.path.join('.')}: ${i.message}`).join(', ');
    throw new ApiError(res.status, detail || data.message || `HTTP ${res.status}`, data.error ?? 'error');
  }
  return data as T;
}

export const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return p.length ? `?${new URLSearchParams(p.map(([k, v]) => [k, String(v)]))}` : '';
};
