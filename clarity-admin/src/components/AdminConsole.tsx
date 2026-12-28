'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { adminApi } from '@/lib/api';
import type { AdminUser } from '@/lib/types';
import { AccountModal } from './AccountModal';
import { AnnouncementsTab } from './AnnouncementsTab';
import { ConfigTab } from './ConfigTab';
import { DevicesTab } from './DevicesTab';
import { FeaturesTab } from './FeaturesTab';
import { LoginScreen } from './LoginScreen';
import { OverviewTab } from './OverviewTab';
import { Toast, type ToastState } from './Toast';

type TabId = 'overview' | 'config' | 'features' | 'announcements' | 'devices';

const TABS: { id: TabId; label: string }[] = [
  { id: 'overview', label: 'Dashboard' },
  { id: 'config', label: 'App Config & Versions' },
  { id: 'features', label: 'Feature Flags' },
  { id: 'announcements', label: 'Announcements' },
  { id: 'devices', label: 'Devices' },
];

export function AdminConsole() {
  const [checkingSession, setCheckingSession] = useState(true);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [refreshToken, setRefreshToken] = useState(0);
  const [accountOpen, setAccountOpen] = useState(false);
  const [openAnnouncementModal, setOpenAnnouncementModal] = useState(false);
  const [dbStatus, setDbStatus] = useState<string>('PostgreSQL');
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => setToast(null), 3000);
  }, []);

  const handleUnauthorized = useCallback(() => {
    setAdmin(null);
    setAccountOpen(false);
    notify('Session expired. Please sign in again.', 'error');
  }, [notify]);

  useEffect(() => {
    let active = true;
    async function checkSession() {
      try {
        const current = await adminApi.me();
        if (active) setAdmin(current);
      } catch {
        if (active) setAdmin(null);
      } finally {
        if (active) setCheckingSession(false);
      }
    }
    void checkSession();
    return () => {
      active = false;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  async function handleSignOut() {
    try {
      await adminApi.logout();
    } catch {
      // Clear local session state regardless of network result
    }
    setAdmin(null);
    setAccountOpen(false);
    setActiveTab('overview');
    notify('Signed out');
  }

  function handleOpenNewAnnouncement() {
    setOpenAnnouncementModal(true);
    setActiveTab('announcements');
  }

  const handleInitialModalHandled = useCallback(() => {
    setOpenAnnouncementModal(false);
  }, []);

  if (checkingSession) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted">
        Checking session...
      </div>
    );
  }

  if (!admin) {
    return (
      <>
        <LoginScreen
          onSuccess={(user) => {
            setAdmin(user);
            setActiveTab('overview');
            setRefreshToken((prev) => prev + 1);
            notify('Signed in successfully');
          }}
        />
        <Toast toast={toast} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary font-bold text-on-primary shadow-lg shadow-primary/15">
              C
            </div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold tracking-tight text-foreground">Clarity</span>
              <span className="rounded-full border border-primary/30 bg-primary-container px-2 py-0.5 text-xs font-medium text-primary">
                Admin Console
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="hidden items-center rounded-full border border-success/30 bg-success-container px-3 py-1 text-xs text-success sm:flex">
              <span className="mr-2 h-2 w-2 rounded-full bg-success" aria-hidden="true" />
              {dbStatus}
            </div>

            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-surface-variant px-3 py-1.5 text-xs text-foreground hover:bg-border cursor-pointer"
            >
              <span className="max-w-[160px] truncate">{admin.email}</span>
            </button>

            <button
              type="button"
              onClick={() => setRefreshToken((prev) => prev + 1)}
              className="rounded-lg border border-border bg-surface-variant px-3 py-1.5 text-xs text-muted hover:bg-border hover:text-foreground cursor-pointer"
              title="Refresh"
            >
              Refresh
            </button>
          </div>
        </div>

        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto border-t border-border/70 px-4 sm:gap-4 sm:px-6 lg:px-8">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium cursor-pointer ${
                  isActive
                    ? 'border-primary text-primary'
                    : 'border-transparent text-muted hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {activeTab === 'overview' ? (
          <OverviewTab
            refreshToken={refreshToken}
            onDatabaseStatus={setDbStatus}
            onOpenNewAnnouncement={handleOpenNewAnnouncement}
            onUnauthorized={handleUnauthorized}
            onNotify={notify}
          />
        ) : null}
        {activeTab === 'config' ? (
          <ConfigTab
            refreshToken={refreshToken}
            onUnauthorized={handleUnauthorized}
            onNotify={notify}
          />
        ) : null}
        {activeTab === 'features' ? (
          <FeaturesTab
            refreshToken={refreshToken}
            onUnauthorized={handleUnauthorized}
            onNotify={notify}
          />
        ) : null}
        {activeTab === 'announcements' ? (
          <AnnouncementsTab
            refreshToken={refreshToken}
            initialModalOpen={openAnnouncementModal}
            onInitialModalHandled={handleInitialModalHandled}
            onUnauthorized={handleUnauthorized}
            onNotify={notify}
          />
        ) : null}
        {activeTab === 'devices' ? (
          <DevicesTab
            refreshToken={refreshToken}
            onUnauthorized={handleUnauthorized}
            onNotify={notify}
          />
        ) : null}
      </main>

      <AccountModal
        open={accountOpen}
        admin={admin}
        onClose={() => setAccountOpen(false)}
        onSignOut={() => void handleSignOut()}
        onUnauthorized={handleUnauthorized}
        onNotify={notify}
      />
      <Toast toast={toast} />
    </div>
  );
}
