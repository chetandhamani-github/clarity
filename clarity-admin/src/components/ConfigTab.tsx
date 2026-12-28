'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { adminApi, ApiError } from '@/lib/api';

interface ConfigTabProps {
  refreshToken: number;
  onUnauthorized: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

export function ConfigTab({ refreshToken, onUnauthorized, onNotify }: ConfigTabProps) {
  const [minVersion, setMinVersion] = useState('1.0.0');
  const [latestVersion, setLatestVersion] = useState('1.0.0');
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const cfg = await adminApi.getConfig();
        if (!active) return;
        setMinVersion(cfg.minVersion);
        setLatestVersion(cfg.latestVersion);
        setMaintenanceMode(cfg.maintenanceMode);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
        } else {
          onNotify(err instanceof Error ? err.message : 'Failed to load configuration', 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [refreshToken, onNotify, onUnauthorized]);

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    try {
      await adminApi.updateConfig({
        minVersion: minVersion.trim(),
        latestVersion: latestVersion.trim(),
        maintenanceMode,
      });
      onNotify('Configuration saved successfully');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to save configuration', 'error');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="max-w-2xl rounded-2xl border border-border bg-surface p-6">
      <h2 className="text-lg font-semibold text-foreground">
        Application Configuration &amp; Version Gating
      </h2>
      <p className="mb-6 mt-1 text-xs text-muted">
        Manage mandatory updates and client maintenance gates without deploying new app binaries.
      </p>

      {loading ? (
        <div className="py-8 text-sm text-muted">Loading configuration...</div>
      ) : (
        <form onSubmit={handleSave} className="space-y-5">
          <div>
            <label
              htmlFor="cfg-min-version"
              className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted"
            >
              Minimum Supported App Version
            </label>
            <input
              id="cfg-min-version"
              type="text"
              required
              value={minVersion}
              onChange={(e) => setMinVersion(e.target.value)}
              placeholder="1.0.0"
              className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
            />
            <p className="mt-1.5 text-xs text-muted">
              Users running a version lower than this are prompted by the Force Update screen.
            </p>
          </div>

          <div>
            <label
              htmlFor="cfg-latest-version"
              className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted"
            >
              Latest Release Version
            </label>
            <input
              id="cfg-latest-version"
              type="text"
              required
              value={latestVersion}
              onChange={(e) => setLatestVersion(e.target.value)}
              placeholder="1.0.0"
              className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
            />
            <p className="mt-1.5 text-xs text-muted">
              Newest version published on the Play Store or App Store.
            </p>
          </div>

          <div className="flex items-center justify-between border-t border-border pt-4">
            <div>
              <p className="text-sm font-medium text-foreground">Maintenance Mode</p>
              <p className="text-xs text-muted">
                Blocks all mobile app usage with a friendly maintenance overlay.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={maintenanceMode}
              onClick={() => setMaintenanceMode((prev) => !prev)}
              className={`relative h-6 w-11 shrink-0 rounded-full cursor-pointer ${
                maintenanceMode ? 'bg-warning' : 'bg-surface-variant'
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-white transition-transform ${
                  maintenanceMode ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex justify-end pt-3">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Configuration'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
