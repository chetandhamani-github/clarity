import { apiClient } from './client';
import { AuthResponse, GoogleAuthPayload, UserDTO } from './types';
import {
  getInstallationId,
  getPersistentDeviceKey,
  resolveAnonymousUserId,
} from '@/utils/installationId';

/**
 * Sends Google authentication payload to backend to register or login,
 * attaching device identity so the backend links this device to the user account.
 */
export async function loginWithGoogleApi(payload: GoogleAuthPayload): Promise<AuthResponse> {
  const installationId = getInstallationId();
  const [deviceKey, anonymousUserId] = await Promise.all([
    getPersistentDeviceKey().catch(() => undefined),
    resolveAnonymousUserId().catch(() => undefined),
  ]);

  return apiClient.post<AuthResponse>(
    '/api/v1/auth/google',
    {
      ...payload,
      ...(deviceKey && !payload.deviceKey ? { deviceKey } : {}),
      ...(anonymousUserId && !payload.anonymousUserId ? { anonymousUserId } : {}),
    },
    {
      headers: {
        'X-Installation-Id': installationId,
        ...(deviceKey ? { 'X-Device-Key': deviceKey } : {}),
      },
    }
  );
}

/**
 * Fetches the currently authenticated user profile from backend.
 */
export async function fetchCurrentUserApi(): Promise<UserDTO> {
  return apiClient.get<UserDTO>('/api/v1/auth/me');
}

/**
 * Informs backend to invalidate the current session token.
 */
export async function logoutApi(): Promise<void> {
  try {
    await apiClient.post<void>('/api/v1/auth/logout', {});
  } catch {
    // Ignore network failure on logout
  }
}
