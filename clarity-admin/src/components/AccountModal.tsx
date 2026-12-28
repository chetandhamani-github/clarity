'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { adminApi, ApiError } from '@/lib/api';
import type { AdminUser } from '@/lib/types';

interface AccountModalProps {
  open: boolean;
  admin: AdminUser;
  onClose: () => void;
  onSignOut: () => void;
  onUnauthorized: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

export function AccountModal({
  open,
  admin,
  onClose,
  onSignOut,
  onUnauthorized,
  onNotify,
}: AccountModalProps) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [creatingUser, setCreatingUser] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    async function load() {
      setLoadingUsers(true);
      try {
        const list = await adminApi.listAdminUsers();
        if (active) setUsers(list);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
        } else {
          onNotify(err instanceof Error ? err.message : 'Failed to load admin users', 'error');
        }
      } finally {
        if (active) setLoadingUsers(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [open, onNotify, onUnauthorized]);

  if (!open) {
    return null;
  }

  async function handleChangePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      onNotify('New passwords do not match', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      await adminApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify('Password updated and other sessions revoked');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to update password', 'error');
      }
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleCreateUser(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreatingUser(true);
    try {
      await adminApi.createAdminUser({
        name: newName.trim(),
        email: newEmail.trim(),
        password: newUserPassword,
      });
      setNewName('');
      setNewEmail('');
      setNewUserPassword('');
      onNotify('Admin account created');
      const list = await adminApi.listAdminUsers();
      setUsers(list);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
      } else {
        onNotify(err instanceof Error ? err.message : 'Failed to create admin user', 'error');
      }
    } finally {
      setCreatingUser(false);
    }
  }

  function handleClose() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setNewName('');
    setNewEmail('');
    setNewUserPassword('');
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-surface p-6 shadow-2xl space-y-6">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-bold text-foreground">Admin Account</h2>
            <p className="mt-0.5 text-xs text-muted">
              {admin.name} · {admin.email} ({admin.role})
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="px-1 text-lg leading-none text-muted hover:text-foreground cursor-pointer"
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        <form onSubmit={handleChangePassword} className="space-y-3 border-t border-border pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
            Change Password
          </h3>
          <input
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current password"
            className="w-full rounded-xl border border-border bg-background px-3.5 py-2 text-xs text-foreground placeholder:text-muted/60 focus:border-primary focus:outline-none"
          />
          <input
            type="password"
            autoComplete="new-password"
            minLength={10}
            maxLength={128}
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (min 10 characters)"
            className="w-full rounded-xl border border-border bg-background px-3.5 py-2 text-xs text-foreground placeholder:text-muted/60 focus:border-primary focus:outline-none"
          />
          <input
            type="password"
            autoComplete="new-password"
            minLength={10}
            maxLength={128}
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Confirm new password"
            className="w-full rounded-xl border border-border bg-background px-3.5 py-2 text-xs text-foreground placeholder:text-muted/60 focus:border-primary focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingPassword}
              className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-60 cursor-pointer"
            >
              {savingPassword ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>

        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
            Admin Users
          </h3>
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-background/60">
            {loadingUsers ? (
              <div className="p-3 text-xs text-muted">Loading...</div>
            ) : users.length === 0 ? (
              <div className="p-3 text-xs text-muted">No admin accounts found</div>
            ) : (
              users.map((u) => (
                <div key={u.id} className="flex items-center justify-between p-3 text-xs">
                  <div>
                    <span className="block font-medium text-foreground">{u.name}</span>
                    <span className="font-mono text-[11px] text-muted">{u.email}</span>
                  </div>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                      u.active
                        ? 'border-success/30 bg-success-container text-success'
                        : 'border-border bg-surface-variant text-muted'
                    }`}
                  >
                    {u.role}
                  </span>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleCreateUser} className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-2">
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Full name"
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted/60 focus:border-primary focus:outline-none"
            />
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="Email address"
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted/60 focus:border-primary focus:outline-none"
            />
            <input
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
              value={newUserPassword}
              onChange={(e) => setNewUserPassword(e.target.value)}
              placeholder="Temporary password (min 10 characters)"
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted/60 focus:border-primary focus:outline-none sm:col-span-2"
            />
            <div className="flex justify-end sm:col-span-2">
              <button
                type="submit"
                disabled={creatingUser}
                className="rounded-xl border border-border bg-surface-variant px-4 py-2 text-xs font-medium text-foreground hover:bg-border disabled:opacity-60 cursor-pointer"
              >
                {creatingUser ? 'Creating...' : '+ Add Admin User'}
              </button>
            </div>
          </form>
        </div>

        <div className="flex items-center justify-between border-t border-border pt-4">
          <button
            type="button"
            onClick={onSignOut}
            className="rounded-xl border border-danger/30 bg-danger-container px-4 py-2 text-xs font-medium text-red-200 hover:border-danger/60 cursor-pointer"
          >
            Sign Out
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 text-xs font-medium text-muted hover:text-foreground cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
