import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as SecureStore from 'expo-secure-store';
import forge from 'node-forge';
import { mmkv } from '@/lib/storage';

const INSTALLATION_ID_STORAGE_KEY = 'clarity_device_installation_id';
const DEVICE_KEY_STORAGE_KEY = 'clarity_device_persistent_key';
const ANONYMOUS_USER_ID_STORAGE_KEY = 'clarity_anonymous_user_id';
const IOS_KEYCHAIN_DEVICE_SEED_KEY = 'clarity_ios_device_seed_v1';
const IOS_KEYCHAIN_ANON_USER_KEY = 'clarity_ios_anon_user_v1';
const WEB_LOCAL_DEVICE_SEED_KEY = 'clarity_web_device_seed_v1';

const DEVICE_KEY_HEX_PATTERN = /^[0-9a-f]{64}$/i;
const VALID_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const INVALID_ANDROID_IDS = new Set([
  '9774d56d682e549c',
  '0000000000000000',
  'unknown',
  'null',
  'undefined',
]);

let inFlightDeviceKeyPromise: Promise<string | undefined> | null = null;
let inFlightAnonymousIdPromise: Promise<string> | null = null;

/**
 * Standard RFC4122 v4 UUID generator
 */
function generateUUIDv4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r % 4) + 8;
    return v.toString(16);
  });
}

function hashScopedIdentifier(platform: string, rawSeed: string): string {
  return forge.md.sha256
    .create()
    .update(`clarity:device-v1:${platform}:${rawSeed.trim().toLowerCase()}`)
    .digest()
    .toHex();
}

function isValidAndroidId(rawId: string | null | undefined): rawId is string {
  if (!rawId) return false;
  const trimmed = rawId.trim().toLowerCase();
  return trimmed.length >= 8 && !INVALID_ANDROID_IDS.has(trimmed);
}

/**
 * Retrieves the persistent installationId for this device installation.
 * Generates a UUID on the first launch and stores it in MMKV to be reused until uninstall.
 */
export function getInstallationId(): string {
  const existingId = mmkv.getString(INSTALLATION_ID_STORAGE_KEY);
  if (existingId && existingId.trim().length > 0) {
    return existingId;
  }

  const newId = generateUUIDv4();
  mmkv.set(INSTALLATION_ID_STORAGE_KEY, newId);
  return newId;
}

/**
 * Synchronous read of the cached salted SHA-256 deviceKey if already resolved.
 */
export function getCachedDeviceKey(): string | undefined {
  const cached = mmkv.getString(DEVICE_KEY_STORAGE_KEY);
  if (cached && DEVICE_KEY_HEX_PATTERN.test(cached)) {
    return cached;
  }
  return undefined;
}

/**
 * Resolves a privacy-preserving, reinstall-persistent device key scoped to the Clarity app:
 * - Android: salted SHA-256 hash of Settings.Secure.ANDROID_ID (survives reinstalls)
 * - iOS: salted SHA-256 hash of a UUID stored in iOS Keychain via SecureStore (survives reinstalls)
 * - Web: salted SHA-256 hash of a localStorage seed
 */
export function getPersistentDeviceKey(): Promise<string | undefined> {
  const cached = getCachedDeviceKey();
  if (cached) {
    return Promise.resolve(cached);
  }

  if (inFlightDeviceKeyPromise) {
    return inFlightDeviceKeyPromise;
  }

  inFlightDeviceKeyPromise = resolvePersistentDeviceKey().finally(() => {
    inFlightDeviceKeyPromise = null;
  });
  return inFlightDeviceKeyPromise;
}

async function resolvePersistentDeviceKey(): Promise<string | undefined> {
  try {
    if (Platform.OS === 'android') {
      const rawAndroidId = Application.getAndroidId();
      if (!isValidAndroidId(rawAndroidId)) {
        return undefined;
      }
      const hashed = hashScopedIdentifier('android', rawAndroidId);
      mmkv.set(DEVICE_KEY_STORAGE_KEY, hashed);
      return hashed;
    }

    if (Platform.OS === 'ios') {
      let seed: string | null = null;
      try {
        seed = await SecureStore.getItemAsync(IOS_KEYCHAIN_DEVICE_SEED_KEY);
      } catch {
        // Keychain temporarily inaccessible (e.g. device locked before first unlock)
      }

      if (!seed || seed.trim().length < 8) {
        const candidate = generateUUIDv4();
        try {
          await SecureStore.setItemAsync(IOS_KEYCHAIN_DEVICE_SEED_KEY, candidate);
          seed = candidate;
        } catch {
          try {
            const idfv = await Application.getIosIdForVendorAsync();
            if (idfv && idfv.trim().length >= 8) {
              seed = idfv.trim();
            }
          } catch {
            // Fall through if native IDFV unavailable
          }
        }
      }

      if (!seed || seed.trim().length < 8) {
        return undefined;
      }

      const hashed = hashScopedIdentifier('ios', seed);
      mmkv.set(DEVICE_KEY_STORAGE_KEY, hashed);
      return hashed;
    }

    if (Platform.OS === 'web' && typeof globalThis.localStorage !== 'undefined') {
      let webSeed = globalThis.localStorage.getItem(WEB_LOCAL_DEVICE_SEED_KEY);
      if (!webSeed || webSeed.trim().length < 8) {
        webSeed = generateUUIDv4();
        globalThis.localStorage.setItem(WEB_LOCAL_DEVICE_SEED_KEY, webSeed);
      }
      const hashed = hashScopedIdentifier('web', webSeed);
      mmkv.set(DEVICE_KEY_STORAGE_KEY, hashed);
      return hashed;
    }
  } catch {
    // Never block app startup if platform identifiers are unavailable
  }

  return undefined;
}

/**
 * Synchronous read/create of the client-generated anonymous user ID.
 */
export function getAnonymousUserId(): string {
  const existing = mmkv.getString(ANONYMOUS_USER_ID_STORAGE_KEY);
  if (existing && VALID_ID_PATTERN.test(existing.trim())) {
    return existing.trim();
  }

  const created = generateUUIDv4();
  mmkv.set(ANONYMOUS_USER_ID_STORAGE_KEY, created);
  if (Platform.OS === 'ios') {
    SecureStore.setItemAsync(IOS_KEYCHAIN_ANON_USER_KEY, created).catch(() => {});
  }
  return created;
}

/**
 * Resolves the anonymous user ID, checking iOS Keychain first on reinstall before generating a new ID.
 */
export function resolveAnonymousUserId(): Promise<string> {
  const existing = mmkv.getString(ANONYMOUS_USER_ID_STORAGE_KEY);
  if (existing && VALID_ID_PATTERN.test(existing.trim())) {
    return Promise.resolve(existing.trim());
  }

  if (inFlightAnonymousIdPromise) {
    return inFlightAnonymousIdPromise;
  }

  inFlightAnonymousIdPromise = (async () => {
    if (Platform.OS === 'ios') {
      try {
        const keychainId = await SecureStore.getItemAsync(IOS_KEYCHAIN_ANON_USER_KEY);
        if (keychainId && VALID_ID_PATTERN.test(keychainId.trim())) {
          const normalized = keychainId.trim();
          mmkv.set(ANONYMOUS_USER_ID_STORAGE_KEY, normalized);
          return normalized;
        }
      } catch {
        // Ignore Keychain read failure
      }
    }
    return getAnonymousUserId();
  })().finally(() => {
    inFlightAnonymousIdPromise = null;
  });

  return inFlightAnonymousIdPromise;
}

/**
 * Persists an anonymous user ID (for example, when restoring a cloud/local backup on a new device).
 */
export function setAnonymousUserId(id: string): void {
  const trimmed = id.trim();
  if (!VALID_ID_PATTERN.test(trimmed)) {
    return;
  }
  mmkv.set(ANONYMOUS_USER_ID_STORAGE_KEY, trimmed);
  if (Platform.OS === 'ios') {
    SecureStore.setItemAsync(IOS_KEYCHAIN_ANON_USER_KEY, trimmed).catch(() => {});
  }
}

/**
 * Storage keys preserved when resetting user financial data locally.
 */
export function getPreservedIdentityStorageKeys(): string[] {
  return [INSTALLATION_ID_STORAGE_KEY, DEVICE_KEY_STORAGE_KEY, ANONYMOUS_USER_ID_STORAGE_KEY];
}
