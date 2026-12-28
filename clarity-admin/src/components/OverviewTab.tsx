'use client';

import { useEffect, useState } from 'react';
import { adminApi, ApiError } from '@/lib/api';
import type { AdminStats } from '@/lib/types';

interface OverviewTabProps {
  refreshToken: number;
  onDatabaseStatus: (status: string) => void;
  onOpenNewAnnouncement: () => void;
  onUnauthorized: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

export function OverviewTab({
  refreshToken,
  onDatabaseStatus,
  onOpenNewAnnouncement,
  onUnauthorized,
  onNotify,
}: OverviewTabProps) {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [togglingMaintenance, setTogglingMaintenance] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const data = await adminApi.getStats();
        if (!active) return;
        setStats(data);
        onDatabaseStatus(data.databaseStatus);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
        } else {
          onNotify(err instanceof Error ? err.message : 'Failed to load stats', 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [refreshToken, onDatabaseStatus, onNotify, onUnauthorized]);

  async function setMaintenance(nextValue: boolean) {
    setTogglingMaintenance(true);
    try {
      const cfg = await adminApi.getConfig();
      await adminApi.updateConfig({
        minVersion: cfg.minVersion,
        latestVersion: cfg.latestVersion,
        maintenanceMode: nextValue,
      });
      onNotify(nextValue ? 'Maintenance mode enabled' : 'Maintenance mode disabled');
      const updated = await adminApi.getStats();
      setStats(updated);
      onDatabaseStatus(updated.databaseStatus);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to update maintenance mode', 'error');
      }
    } finally {
      setTogglingMaintenance(false);
    }
  }

  return (
    <section className="space-y-6">
      {stats?.maintenanceMode ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-warning/40 bg-warning-container p-4 text-amber-200 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-bold">Maintenance Mode is ACTIVE</p>
            <p className="mt-0.5 text-xs text-amber-200/80">
              Mobile app users currently see the maintenance overlay and cannot use the app.
            </p>
          </div>
          <button
            type="button"
            disabled={togglingMaintenance}
            onClick={() => void setMaintenance(false)}
            className="rounded-lg bg-warning px-3.5 py-1.5 text-xs font-semibold text-black hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            Turn Off
          </button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-surface p-5">
          <span className="text-xs font-medium uppercase tracking-wider text-muted">
            Unique Devices
          </span>
          <div className="mt-2 text-3xl font-bold tabular-nums text-foreground">
            {loading || !stats ? '—' : stats.totalDevices.toLocaleString()}
          </div>
          <span className="mt-1 block text-xs text-muted">
            {stats
              ? `${stats.uniqueUsers.toLocaleString()} unique users · ${stats.totalInstallations.toLocaleString()} installs`
              : 'Deduplicated by device identity'}
          </span>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <span className="text-xs font-medium uppercase tracking-wider text-muted">
            Active This Week
          </span>
          <div className="mt-2 text-3xl font-bold tabular-nums text-primary">
            {loading || !stats ? '—' : stats.activeDevicesLast7Days.toLocaleString()}
          </div>
          <span className="mt-1 block text-xs text-muted">Devices seen in last 7 days</span>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <span className="text-xs font-medium uppercase tracking-wider text-muted">
            Min App Version
          </span>
          <div className="mt-2 text-3xl font-bold tabular-nums text-foreground">
            {loading || !stats ? '—' : stats.minAppVersion}
          </div>
          <span className="mt-1 block text-xs text-muted">
            {stats ? `Latest: ${stats.latestAppVersion}` : 'Older versions are force-updated'}
          </span>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <span className="text-xs font-medium uppercase tracking-wider text-muted">
            Feature Flags
          </span>
          <div className="mt-2 text-3xl font-bold tabular-nums text-success">
            {loading || !stats ? '—' : stats.totalFeatureFlags.toLocaleString()}
          </div>
          <span className="mt-1 block text-xs text-muted">
            {stats
              ? `${stats.activeAnnouncements} active announcements`
              : 'Managed remote flags'}
          </span>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-6">
        <h2 className="mb-4 text-base font-semibold text-foreground">Quick Remote Controls</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-background/60 p-4">
            <div>
              <p className="text-sm font-medium text-foreground">Emergency Maintenance Mode</p>
              <p className="mt-0.5 text-xs text-muted">
                Instantly shows the maintenance overlay on mobile clients
              </p>
            </div>
            <button
              type="button"
              disabled={togglingMaintenance || !stats}
              onClick={() => void setMaintenance(!(stats?.maintenanceMode ?? false))}
              className={`shrink-0 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-60 cursor-pointer ${
                stats?.maintenanceMode
                  ? 'bg-warning text-black'
                  : 'border border-border bg-surface-variant text-foreground hover:bg-border'
              }`}
            >
              {stats?.maintenanceMode ? 'Turn Off' : 'Enable'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-background/60 p-4">
            <div>
              <p className="text-sm font-medium text-foreground">Broadcast Announcement</p>
              <p className="mt-0.5 text-xs text-muted">
                Create a notice visible on the mobile home dashboard
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenNewAnnouncement}
              className="shrink-0 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover cursor-pointer"
            >
              + New Banner
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
