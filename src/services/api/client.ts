import { NativeModules, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { useNetworkStore } from '@/store/use-network-store';

export class ApiError extends Error {
  public status: number;
  public data?: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

interface RequestOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10000;

// Resolve default base URL based on platform if environment variable is not provided
function getDefaultBaseUrl(): string {
  if (process.env.EXPO_PUBLIC_BACKEND_URL) {
    return process.env.EXPO_PUBLIC_BACKEND_URL;
  }

  // In development, attempt to resolve the host from Metro bundler if available
  if (__DEV__) {
    const hostUri =
      Constants.expoConfig?.hostUri ?? Constants.manifest2?.extra?.expoClient?.hostUri;
    if (hostUri) {
      const host = hostUri.split(':')[0];
      if (host) {
        return `http://${host}:8080`;
      }
    }

    const scriptURL = (NativeModules.SourceCode as { scriptURL?: string } | undefined)?.scriptURL;
    if (scriptURL) {
      try {
        const url = new URL(scriptURL);
        if (url.hostname) {
          return `http://${url.hostname}:8080`;
        }
      } catch {
        // Ignore URL parsing errors
      }
    }
  }

  // Android emulator routes host machine loopback to 10.0.2.2 in dev;
  // physical Android devices in dev use localhost:8080 (forwarded via `adb reverse tcp:8080 tcp:8080`)
  if (__DEV__) {
    if (Platform.OS === 'android') {
      return Device.isDevice ? 'http://localhost:8080' : 'http://10.0.2.2:8080';
    }
    return 'http://localhost:8080';
  }

  return 'https://clarity-lqdi.onrender.com';
}

// Dynamically resolve fetch implementation (nitro-fetch on native, global fetch fallback)
function getFetchImplementation(): typeof fetch {
  try {
    const nitro = require('react-native-nitro-fetch');
    if (nitro && typeof nitro.fetch === 'function') {
      return nitro.fetch;
    }
  } catch {
    // Native nitro-fetch not available in test or fallback environment
  }
  return globalThis.fetch;
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

class ApiClient {
  private baseUrl: string;
  private authToken: string | null = null;

  constructor() {
    this.baseUrl = normalizeBaseUrl(getDefaultBaseUrl());
  }

  public setBaseUrl(url: string) {
    this.baseUrl = normalizeBaseUrl(url);
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public setAuthToken(token: string | null) {
    this.authToken = token;
  }

  public getAuthToken(): string | null {
    return this.authToken;
  }

  private logRequest(_method: string, _url: string, _body?: unknown) {}
  private logResponse(_method: string, _url: string, _status: number, _data?: unknown) {}
  private logError(_method: string, _url: string, _error: unknown) {}

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    endpoint: string,
    body?: unknown,
    options?: RequestOptions
  ): Promise<T> {
    const cleanBaseUrl = this.baseUrl.replace(/\/+$/, '');
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const url = endpoint.startsWith('http') ? endpoint : `${cleanBaseUrl}${cleanEndpoint}`;
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    this.logRequest(method, url, body);

    const isSameOrigin = !endpoint.startsWith('http') || url.startsWith(cleanBaseUrl);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(this.authToken && isSameOrigin ? { Authorization: `Bearer ${this.authToken}` } : {}),
      ...(method !== 'GET' ? { 'X-Idempotency-Key': `${Date.now()}-${Math.random().toString(36).substring(2, 9)}` } : {}),
      ...options?.headers,
    };

    const fetchFunc = getFetchImplementation();

    try {
      const response = await fetchFunc(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      const responseText = await response.text();
      let parsedData: unknown = null;
      if (responseText && responseText.trim().length > 0) {
        try {
          parsedData = JSON.parse(responseText);
        } catch {
          parsedData = responseText;
        }
      }

      this.logResponse(method, url, response.status, parsedData);

      if (!response.ok) {
        const errorMessage =
          typeof parsedData === 'object' && parsedData !== null && 'message' in parsedData
            ? String((parsedData as Record<string, unknown>).message)
            : `Request failed with status ${response.status}`;
        throw new ApiError(errorMessage, response.status, parsedData);
      }

      useNetworkStore.getState().setIsConnected(true);
      return parsedData as T;
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      this.logError(method, url, err);

      if (err instanceof ApiError) {
        if (err.status === 0 || err.status === 408) {
          useNetworkStore.getState().verifyConnection();
        }
        throw err;
      }

      if (err instanceof Error && err.name === 'AbortError') {
        useNetworkStore.getState().verifyConnection();
        throw new ApiError(`Request timeout after ${timeoutMs}ms`, 408);
      }

      useNetworkStore.getState().verifyConnection();
      const fallbackMessage = err instanceof Error ? err.message : 'Network request failed';
      throw new ApiError(fallbackMessage, 0, err);
    }
  }

  public async get<T>(endpoint: string, options?: RequestOptions): Promise<T> {
    return this.request<T>('GET', endpoint, undefined, options);
  }

  public async post<T>(endpoint: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>('POST', endpoint, body, options);
  }
}

export const apiClient = new ApiClient();
