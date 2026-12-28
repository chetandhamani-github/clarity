'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { adminApi, ApiError } from '@/lib/api';
import type { Announcement } from '@/lib/types';

interface AnnouncementsTabProps {
  refreshToken: number;
  initialModalOpen: boolean;
  onInitialModalHandled: () => void;
  onUnauthorized: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

export function AnnouncementsTab({
  refreshToken,
  initialModalOpen,
  onInitialModalHandled,
  onUnauthorized,
  onNotify,
}: AnnouncementsTabProps) {
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [localReload, setLocalReload] = useState(0);
  const [modalOpen, setModalOpen] = useState(initialModalOpen);

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [active, setActive] = useState(true);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function load() {
      setLoading(true);
      try {
        const data = await adminApi.getAnnouncements();
        if (mounted) setItems(data);
      } catch (err) {
        if (!mounted) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
        } else {
          onNotify(err instanceof Error ? err.message : 'Failed to load announcements', 'error');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }
    void load();
    return () => {
      mounted = false;
    };
  }, [refreshToken, localReload, onNotify, onUnauthorized]);

  useEffect(() => {
    if (initialModalOpen) {
      onInitialModalHandled();
    }
  }, [initialModalOpen, onInitialModalHandled]);

  async function handleToggle(id: string) {
    try {
      await adminApi.toggleAnnouncement(id);
      onNotify('Announcement updated');
      setLocalReload((prev) => prev + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to update announcement', 'error');
      }
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Delete this announcement?')) return;
    try {
      await adminApi.deleteAnnouncement(id);
      onNotify('Announcement deleted');
      setLocalReload((prev) => prev + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to delete announcement', 'error');
      }
    }
  }

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreating(true);
    try {
      await adminApi.createAnnouncement({
        title: title.trim(),
        message: message.trim(),
        active,
      });
      setTitle('');
      setMessage('');
      setActive(true);
      setModalOpen(false);
      onNotify('Announcement published');
      setLocalReload((prev) => prev + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to create announcement', 'error');
      }
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Broadcast Announcements</h2>
          <p className="text-xs text-muted">
            Manage notices and welcome banners displayed to mobile users.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover cursor-pointer"
        >
          + New Announcement
        </button>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center text-sm text-muted">
          Loading announcements...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center text-sm text-muted">
          No announcements created yet
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {items.map((a) => (
            <div
              key={a.id}
              className={`flex flex-col justify-between rounded-2xl border bg-surface p-5 ${
                a.active ? 'border-primary/40' : 'border-border'
              }`}
            >
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-foreground">{a.title}</h3>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                      a.active
                        ? 'border-primary/30 bg-primary-container text-primary'
                        : 'border-border bg-surface-variant text-muted'
                    }`}
                  >
                    {a.active ? 'ACTIVE' : 'INACTIVE'}
                  </span>
                </div>
                <p className="mb-4 text-xs leading-relaxed text-muted">{a.message}</p>
              </div>
              <div className="flex items-center justify-between border-t border-border pt-3 text-[11px] text-muted">
                <span>Created {new Date(a.createdAt).toLocaleDateString()}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggle(a.id)}
                    className="rounded-lg border border-border bg-surface-variant px-2.5 py-1 text-foreground hover:bg-border cursor-pointer"
                  >
                    {a.active ? 'Deactivate' : 'Activate'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(a.id)}
                    className="rounded-lg px-2 py-1 text-muted hover:bg-danger-container hover:text-danger cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 shadow-2xl">
            <h3 className="mb-1 text-base font-bold text-foreground">Broadcast Announcement</h3>
            <p className="mb-4 text-xs text-muted">
              This message appears as a banner in the mobile app.
            </p>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label htmlFor="ann-title" className="mb-1 block text-xs font-medium text-muted">
                  Banner Title
                </label>
                <input
                  id="ann-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Scheduled System Upgrade"
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="ann-msg" className="mb-1 block text-xs font-medium text-muted">
                  Message Content
                </label>
                <textarea
                  id="ann-msg"
                  rows={3}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Write full announcement details..."
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="accent-primary"
                />
                Publish active now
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
                  {creating ? 'Publishing...' : 'Publish Banner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
