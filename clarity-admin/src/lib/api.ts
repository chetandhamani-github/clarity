import type {
  AdminAuthResponse,
  AdminStats,
  AdminUser,
  Announcement,
  AppConfig,
  Device,
  DeviceStatus,
  FeatureFlag,
  PageResponse,
} from './types';

const API_BASE = '/api/v1/admin';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  });

  if (!res.ok) {
    const errPayload = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errPayload?.message || `Request failed (${res.status})`, res.status);
  }

  return (await res.json()) as T;
}

export const adminApi = {
  login: (email: string, password: string) =>
    request<AdminAuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () =>
    request<{ message: string }>('/auth/logout', {
      method: 'POST',
    }),

  me: () => request<AdminUser>('/auth/me'),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<AdminAuthResponse>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  listAdminUsers: () => request<AdminUser[]>('/auth/users'),

  createAdminUser: (payload: { name: string; email: string; password: string }) =>
    request<AdminUser>('/auth/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getStats: () => request<AdminStats>('/stats'),

  getConfig: () => request<AppConfig>('/config'),

  updateConfig: (payload: Pick<AppConfig, 'minVersion' | 'latestVersion' | 'maintenanceMode'>) =>
    request<AppConfig>('/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getFeatureFlags: () => request<FeatureFlag[]>('/features'),

  createFeatureFlag: (payload: { key: string; description: string; enabled: boolean }) =>
    request<FeatureFlag>('/features', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFeatureFlag: (key: string, payload: { enabled: boolean; description?: string }) =>
    request<FeatureFlag>(`/features/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteFeatureFlag: (key: string) =>
    request<{ message: string; key: string }>(`/features/${encodeURIComponent(key)}`, {
      method: 'DELETE',
    }),

  getAnnouncements: () => request<Announcement[]>('/announcements'),

  createAnnouncement: (payload: { title: string; message: string; active: boolean }) =>
    request<Announcement>('/announcements', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleAnnouncement: (id: string) =>
    request<Announcement>(`/announcements/${encodeURIComponent(id)}/toggle`, {
      method: 'PUT',
    }),

  deleteAnnouncement: (id: string) =>
    request<{ message: string }>(`/announcements/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getDevices: (page = 0, size = 25, search = '') => {
    const params = new URLSearchParams({
      page: String(page),
      size: String(size),
    });
    const trimmed = search.trim();
    if (trimmed) {
      params.set('search', trimmed);
    }
    return request<PageResponse<Device>>(`/devices?${params.toString()}`);
  },

  updateDeviceStatus: (installationId: string, status: DeviceStatus) =>
    request<Device>(`/devices/${encodeURIComponent(installationId)}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    }),
};
