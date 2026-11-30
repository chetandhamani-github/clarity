import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as SecureStore from 'expo-secure-store';
import { mmkv } from '@/lib/storage';
import {
  getAnonymousUserId,
  getCachedDeviceKey,
  getInstallationId,
  getPersistentDeviceKey,
  getPreservedIdentityStorageKeys,
  resolveAnonymousUserId,
  setAnonymousUserId,
} from './installationId';

jest.mock('expo-application', () => ({
  getAndroidId: jest.fn(),
  getIosIdForVendorAsync: jest.fn(),
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

describe('installationId and persistent device identity utilities', () => {
  const originalOs = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    mmkv.clearAll();
    Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true });
  });

  afterAll(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true });
  });

  it('generates a valid UUID on first call and persists it', () => {
    const id1 = getInstallationId();
    expect(typeof id1).toBe('string');
    expect(id1.length).toBeGreaterThan(10);
    // RFC4122 v4 pattern check
    expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  it('returns the same installationId on subsequent calls', () => {
    const id1 = getInstallationId();
    const id2 = getInstallationId();
    const id3 = getInstallationId();

    expect(id1).toBe(id2);
    expect(id2).toBe(id3);
  });

  it('derives deterministic salted SHA-256 deviceKey from ANDROID_ID across simulated reinstalls', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    (Application.getAndroidId as jest.Mock).mockReturnValue('dd96dec43fb81c97');

    const key1 = await getPersistentDeviceKey();
    expect(key1).toMatch(/^[0-9a-f]{64}$/);
    expect(key1).not.toContain('dd96dec43fb81c97');
    expect(getCachedDeviceKey()).toBe(key1);

    // Simulate uninstall/reinstall wiping MMKV while Android keeps ANDROID_ID
    mmkv.clearAll();
    expect(getCachedDeviceKey()).toBeUndefined();

    const key2 = await getPersistentDeviceKey();
    expect(key2).toBe(key1);
  });

  it('ignores known emulator sentinel ANDROID_ID values', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    (Application.getAndroidId as jest.Mock).mockReturnValue('9774d56d682e549c');

    const key = await getPersistentDeviceKey();
    expect(key).toBeUndefined();
    expect(getCachedDeviceKey()).toBeUndefined();
  });

  it('recovers iOS deviceKey and anonymousUserId from Keychain across simulated reinstalls', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    const keychainStore = new Map<string, string>();
    (SecureStore.getItemAsync as jest.Mock).mockImplementation((k: string) =>
      Promise.resolve(keychainStore.get(k) ?? null)
    );
    (SecureStore.setItemAsync as jest.Mock).mockImplementation((k: string, v: string) => {
      keychainStore.set(k, v);
      return Promise.resolve();
    });

    const firstInstallDeviceKey = await getPersistentDeviceKey();
    const firstAnonId = await resolveAnonymousUserId();
    expect(firstInstallDeviceKey).toMatch(/^[0-9a-f]{64}$/);
    expect(firstAnonId).toBeTruthy();

    // Simulate iOS app uninstall wiping MMKV while Keychain survives
    mmkv.clearAll();

    const secondInstallDeviceKey = await getPersistentDeviceKey();
    const secondAnonId = await resolveAnonymousUserId();

    expect(secondInstallDeviceKey).toBe(firstInstallDeviceKey);
    expect(secondAnonId).toBe(firstAnonId);
  });

  it('updates anonymousUserId when valid and exposes preserved storage keys', () => {
    setAnonymousUserId('backup-anon-id-1234');
    expect(getAnonymousUserId()).toBe('backup-anon-id-1234');
    expect(getPreservedIdentityStorageKeys()).toEqual([
      'clarity_device_installation_id',
      'clarity_device_persistent_key',
      'clarity_anonymous_user_id',
    ]);
  });
});
