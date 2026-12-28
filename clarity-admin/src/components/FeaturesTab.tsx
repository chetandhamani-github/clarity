'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { adminApi, ApiError } from '@/lib/api';
import type { FeatureFlag } from '@/lib/types';

interface FeaturesTabProps {
  refreshToken: number;
  onUnauthorized: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

export function FeaturesTab({ refreshToken, onUnauthorized, onNotify }: FeaturesTabProps) {
  const [flags, setFlags] = useState<FeatureFlag[]>([]);
  const [loading, setLoading] = useState(true);
  const [localReload, setLocalReload] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);

  const [newKey, setNewKey] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newEnabled, setNewEnabled] = useState(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const data = await adminApi.getFeatureFlags();
        if (active) setFlags(data);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
        } else {
          onNotify(err instanceof Error ? err.message : 'Failed to load feature flags', 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [refreshToken, localReload, onNotify, onUnauthorized]);

  async function handleToggle(flag: FeatureFlag) {
    try {
      await adminApi.updateFeatureFlag(flag.key, {
        enabled: !flag.enabled,
        description: flag.description ?? undefined,
      });
      onNotify(`Flag "${flag.key}" set to ${!flag.enabled ? 'ENABLED' : 'DISABLED'}`);
      setLocalReload((prev) => prev + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to toggle feature flag', 'error');
      }
    }
  }

  async function handleDelete(key: string) {
    if (!window.confirm(`Delete feature flag "${key}"?`)) return;
    try {
      await adminApi.deleteFeatureFlag(key);
      onNotify('Feature flag deleted');
      setLocalReload((prev) => prev + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to delete feature flag', 'error');
      }
    }
  }

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreating(true);
    try {
      await adminApi.createFeatureFlag({
        key: newKey.trim().toLowerCase(),
        description: newDesc.trim(),
        enabled: newEnabled,
      });
      setNewKey('');
      setNewDesc('');
      setNewEnabled(false);
      setModalOpen(false);
      onNotify('Feature flag created');
      setLocalReload((prev) => prev + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to create feature flag', 'error');
      }
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Feature Flags</h2>
          <p className="text-xs text-muted">
            Instantly enable or disable capabilities in Clarity for all users.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover cursor-pointer"
        >
          + Add Feature Flag
        </button>
      </div>

      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
        {loading ? (
          <div className="p-6 text-center text-sm text-muted">Loading feature flags...</div>
        ) : flags.length === 0 ? (
          <div className="p-6 text-center text-sm text-muted">No feature flags found</div>
        ) : (
          flags.map((flag) => (
            <div
              key={flag.key}
              className="flex items-center justify-between gap-4 p-5 hover:bg-surface-elevated"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-foreground">{flag.key}</span>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                      flag.enabled
                        ? 'border-success/30 bg-success-container text-success'
                        : 'border-border bg-surface-variant text-muted'
                    }`}
                  >
                    {flag.enabled ? 'ENABLED' : 'DISABLED'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {flag.description || 'No description provided'}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={flag.enabled}
                  aria-label={`Toggle ${flag.key}`}
                  onClick={() => void handleToggle(flag)}
                  className={`relative h-6 w-11 shrink-0 rounded-full cursor-pointer ${
                    flag.enabled ? 'bg-primary' : 'bg-surface-variant'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-white transition-transform ${
                      flag.enabled ? 'translate-x-5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(flag.key)}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-muted hover:bg-danger-container hover:text-danger cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-2xl">
            <h3 className="mb-1 text-base font-bold text-foreground">New Feature Flag</h3>
            <p className="mb-4 text-xs text-muted">Add a toggleable remote feature key for Clarity.</p>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label htmlFor="flag-key" className="mb-1 block text-xs font-medium text-muted">
                  Key (e.g. splitwise_v2)
                </label>
                <input
                  id="flag-key"
                  type="text"
                  required
                  pattern="^[a-z0-9_]+$"
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="lowercase_with_underscores"
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="flag-desc" className="mb-1 block text-xs font-medium text-muted">
                  Description
                </label>
                <input
                  id="flag-desc"
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="What does this feature gate?"
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={newEnabled}
                  onChange={(e) => setNewEnabled(e.target.checked)}
                  className="accent-primary"
                />
                Enable immediately
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-muted hover:text-foreground cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-60 cursor-pointer"
                >
                  {creating ? 'Creating...' : 'Create Flag'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
