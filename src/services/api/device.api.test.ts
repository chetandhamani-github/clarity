import { apiClient } from './client';
import { checkDeviceStatus, isVersionOutdated, registerDevice } from './device.api';
import {
  getInstallationId,
  getPersistentDeviceKey,
  resolveAnonymousUserId,
} from '@/utils/installationId';
import { fetchRemoteConfig } from './config.api';

jest.mock('./client', () => ({
  apiClient: {
    get: jest.fn(),
    post: jest.fn(),
  },
}));

jest.mock('./config.api', () => ({
  fetchRemoteConfig: jest.fn(),
}));

jest.mock('@/utils/installationId', () => ({
  getInstallationId: jest.fn(() => 'install-uuid-1234'),
  getPersistentDeviceKey: jest.fn(() => Promise.resolve('a'.repeat(64))),
  resolveAnonymousUserId: jest.fn(() => Promise.resolve('anon-uuid-5678')),
}));

describe('device.api version comparison', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('correctly detects when current app version is outdated', () => {
    expect(isVersionOutdated('1.0.0', '1.0.1')).toBe(true);
    expect(isVersionOutdated('1.0.0', '1.1.0')).toBe(true);
    expect(isVersionOutdated('1.0.0', '2.0.0')).toBe(true);
    expect(isVersionOutdated('0.9.9', '1.0.0')).toBe(true);
  });

  it('correctly detects when current app version is up to date or newer', () => {
    expect(isVersionOutdated('1.0.0', '1.0.0')).toBe(false);
    expect(isVersionOutdated('1.0.1', '1.0.0')).toBe(false);
    expect(isVersionOutdated('1.2.0', '1.1.9')).toBe(false);
    expect(isVersionOutdated('2.0.0', '1.9.9')).toBe(false);
  });

  it('sends installationId, deviceKey, and anonymousUserId on registerDevice', async () => {
    (apiClient.post as jest.Mock).mockResolvedValueOnce({
      success: true,
      deviceId: 'backend-uuid-1',
      status: 'ACTIVE',
      installCount: 2,
    });

    const response = await registerDevice();

    expect(getInstallationId).toHaveBeenCalled();
    expect(getPersistentDeviceKey).toHaveBeenCalled();
    expect(resolveAnonymousUserId).toHaveBeenCalled();
    expect(apiClient.post).toHaveBeenCalledWith(
      '/api/v1/devices/register',
      expect.objectContaining({
        installationId: 'install-uuid-1234',
        deviceKey: 'a'.repeat(64),
        anonymousUserId: 'anon-uuid-5678',
      }),
      {
        headers: {
          'X-Installation-Id': 'install-uuid-1234',
          'X-Device-Key': 'a'.repeat(64),
        },
        timeoutMs: 25000,
      }
    );
    expect(response?.installCount).toBe(2);
  });

  it('forwards X-Device-Key header on checkDeviceStatus', async () => {
    (apiClient.get as jest.Mock).mockResolvedValueOnce({ status: 'BLOCKED' });
    (fetchRemoteConfig as jest.Mock).mockResolvedValueOnce({
      minVersion: '1.0.0',
      latestVersion: '1.0.0',
      maintenanceMode: false,
    });

    const result = await checkDeviceStatus();

    expect(apiClient.get).toHaveBeenCalledWith('/api/v1/devices/install-uuid-1234/status', {
      headers: { 'X-Device-Key': 'a'.repeat(64) },
    });
    expect(result.blocked).toBe(true);
    expect(result.allowed).toBe(false);
  });
});
