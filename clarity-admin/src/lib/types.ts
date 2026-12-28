export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  createdAt: string | null;
  lastLoginAt: string | null;
}

export interface AdminAuthResponse {
  token: string;
  expiresAt: string;
  admin: AdminUser;
}

export interface AdminStats {
  totalDevices: number;
  totalInstallations: number;
  uniqueUsers: number;
  authenticatedDevices: number;
  activeDevicesLast7Days: number;
  maintenanceMode: boolean;
  minAppVersion: string;
  latestAppVersion: string;
  activeAnnouncements: number;
  totalFeatureFlags: number;
  databaseStatus: string;
}

export interface AppConfig {
  id?: string;
  minVersion: string;
  latestVersion: string;
  maintenanceMode: boolean;
  updatedAt?: string;
}

export interface FeatureFlag {
  id: string;
  key: string;
  enabled: boolean;
  description: string | null;
  updatedAt: string;
}

export interface Announcement {
  id: string;
  title: string;
  message: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type DeviceStatus = 'ACTIVE' | 'BLOCKED' | 'SUSPENDED';

export interface Device {
  id: string;
  installationId: string;
  deviceKey: string | null;
  platform: string | null;
  appVersion: string | null;
  buildNumber: string | null;
  deviceModel: string | null;
  deviceName: string | null;
  installCount: number | null;
  anonymousUserId: string | null;
  userId: string | null;
  status: DeviceStatus;
  createdAt: string;
  updatedAt: string;
  lastSeen: string;
}

export interface PageResponse<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
}
