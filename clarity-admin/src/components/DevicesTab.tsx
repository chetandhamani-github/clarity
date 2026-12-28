'use client';

import { useEffect, useState } from 'react';
import { adminApi, ApiError } from '@/lib/api';
import type { Device, DeviceStatus } from '@/lib/types';

const PAGE_SIZE = 25;

interface DevicesTabProps {
  refreshToken: number;
  onUnauthorized: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

export function DevicesTab({ refreshToken, onUnauthorized, onNotify }: DevicesTabProps) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [page, setPage] = useState(0);
  const [totalElements, setTotalElements] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [localReload, setLocalReload] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const res = await adminApi.getDevices(page, PAGE_SIZE, searchQuery);
        if (!active) return;
        if (page > 0 && res.content.length === 0 && res.totalPages > 0 && page >= res.totalPages) {
          setPage(res.totalPages - 1);
          return;
        }
        setDevices(res.content);
        setTotalElements(res.totalElements);
        setTotalPages(res.totalPages);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
        } else {
          onNotify(err instanceof Error ? err.message : 'Failed to load devices', 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [page, searchQuery, refreshToken, localReload, onNotify, onUnauthorized]);

  async function handleStatusChange(installationId: string, status: DeviceStatus) {
    try {
      await adminApi.updateDeviceStatus(installationId, status);
      onNotify(`Device status changed to ${status}`);
      setLocalReload((prev) => prev + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to update device status', 'error');
      }
    }
  }

  const startIndex = totalElements === 0 ? 0 : page * PAGE_SIZE + 1;
  const endIndex = totalElements === 0 ? 0 : Math.min(totalElements, page * PAGE_SIZE + devices.length);

  return (
    <section className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Registered Devices</h2>
          <p className="text-xs text-muted">
            Installation telemetry and remote device status controls.
          </p>
        </div>
        <input
          type="text"
          value={searchInput}
          onChange={(e) => {
            setSearchInput(e.target.value);
            setPage(0);
          }}
          placeholder="Search platform, model, or ID..."
          className="w-full rounded-xl border border-border bg-surface px-3.5 py-2 text-xs text-foreground placeholder:text-muted/60 focus:border-primary focus:outline-none sm:w-64"
        />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-background/60 uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Device / Model</th>
              <th className="px-4 py-3">Identity</th>
              <th className="px-4 py-3">Platform</th>
              <th className="px-4 py-3">Installs</th>
              <th className="px-4 py-3">App Version</th>
              <th className="px-4 py-3">Last Seen</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loading ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-muted">
                  Loading devices...
                </td>
              </tr>
            ) : devices.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-muted">
                  {searchQuery ? `No devices matching "${searchQuery}"` : 'No registered devices found'}
                </td>
              </tr>
            ) : (
              devices.map((d) => {
                const statusClasses =
                  d.status === 'BLOCKED'
                    ? 'border-danger/30 bg-danger-container text-danger'
                    : d.status === 'SUSPENDED'
                      ? 'border-warning/30 bg-warning-container text-warning'
                      : 'border-success/30 bg-success-container text-success';

                return (
                  <tr key={d.id} className="hover:bg-surface-elevated">
                    <td className="px-4 py-3.5">
                      <span className="block font-medium text-foreground">
                        {d.deviceModel || d.deviceName || 'Unknown Device'}
                      </span>
                      <span className="font-mono text-[10px] text-muted">{d.installationId}</span>
                    </td>
                    <td className="px-4 py-3.5">
                      {d.userId ? (
                        <>
                          <span className="rounded border border-success/30 bg-success-container px-2 py-0.5 text-[10px] text-success">
                            Signed-in
                          </span>
                          <span className="mt-1 block font-mono text-[10px] text-muted">
                            User: {d.userId.slice(0, 8)}…
                          </span>
                        </>
                      ) : d.deviceKey ? (
                        <>
                          <span className="rounded border border-primary/30 bg-primary-container px-2 py-0.5 text-[10px] text-primary">
                            Device Key
                          </span>
                          <span className="mt-1 block font-mono text-[10px] text-muted">
                            Key: {d.deviceKey.slice(0, 10)}…
                          </span>
                        </>
                      ) : (
                        <span className="rounded bg-surface-variant px-2 py-0.5 text-[10px] text-muted">
                          Install Only
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 capitalize">
                      <span className="rounded bg-surface-variant px-2 py-0.5 font-mono text-[10px] text-foreground">
                        {d.platform || 'N/A'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-mono tabular-nums text-foreground">
                      {d.installCount ?? 1}
                    </td>
                    <td className="px-4 py-3.5 font-mono">{d.appVersion || '1.0.0'}</td>
                    <td className="px-4 py-3.5 text-muted">
                      {new Date(d.lastSeen).toLocaleString()}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className={`rounded border px-2 py-0.5 text-[10px] font-bold ${statusClasses}`}>
                        {d.status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      {d.status === 'ACTIVE' ? (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(d.installationId, 'BLOCKED')}
                          className="rounded border border-danger/30 bg-danger-container px-2.5 py-1 text-[11px] text-red-200 hover:border-danger/60 cursor-pointer"
                        >
                          Block
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(d.installationId, 'ACTIVE')}
                          className="rounded border border-success/30 bg-success-container px-2.5 py-1 text-[11px] text-success hover:border-success/60 cursor-pointer"
                        >
                          Activate
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        <div className="flex flex-col items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-muted sm:flex-row">
          <span>
            {totalElements === 0
              ? '0 devices'
              : `Showing ${startIndex}–${endIndex} of ${totalElements.toLocaleString()} devices`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading || page <= 0}
              onClick={() => setPage((prev) => Math.max(0, prev - 1))}
              className="rounded-lg border border-border bg-surface-variant px-3 py-1.5 text-xs text-foreground hover:bg-border disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <span className="px-2 tabular-nums">
              Page {totalPages === 0 ? 0 : page + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={loading || page + 1 >= totalPages}
              onClick={() => setPage((prev) => prev + 1)}
              className="rounded-lg border border-border bg-surface-variant px-3 py-1.5 text-xs text-foreground hover:bg-border disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
