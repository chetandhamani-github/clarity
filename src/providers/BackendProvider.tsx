import { ForceUpdateScreen } from '@/components/backend/ForceUpdateScreen';
import { FullScreenBlockedScreen } from '@/components/backend/FullScreenBlockedScreen';
import { MaintenanceScreen } from '@/components/backend/MaintenanceScreen';
import { SplitwiseSyncService } from '@/modules/splitwise/services/SplitwiseSyncService';
import { fetchAnnouncements } from '@/services/api/announcement.api';
import { fetchRemoteConfig } from '@/services/api/config.api';
import { checkDeviceStatus, registerDevice } from '@/services/api/device.api';
import { fetchFeatureFlags } from '@/services/api/feature.api';
import { DeviceStatusResult } from '@/services/api/types';
import { useFeatureFlagStore } from '@/store/featureFlag.store';
import { useRemoteConfigStore } from '@/store/remoteConfig.store';
import { initNetworkMonitoring } from '@/store/use-network-store';
import { getInstallationId } from '@/utils/installationId';
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, StyleSheet, View } from 'react-native';

interface BackendContextValue {
  installationId: string;
  deviceStatus: DeviceStatusResult | null;
  refreshStatus: () => Promise<void>;
}

const BackendContext = createContext<BackendContextValue>({
  installationId: '',
  deviceStatus: null,
  refreshStatus: async () => {},
});

export function useBackend(): BackendContextValue {
  return useContext(BackendContext);
}

interface BackendProviderProps {
  children: ReactNode;
}

const FOREGROUND_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;

export function BackendProvider({ children }: BackendProviderProps) {
  const [installationId] = useState<string>(() => getInstallationId());
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatusResult | null>(null);
  const startupInFlightRef = useRef<Promise<void> | null>(null);
  const lastRegisteredAtRef = useRef<number>(0);
  const deviceStatusRef = useRef<DeviceStatusResult | null>(null);

  const setConfig = useRemoteConfigStore((state) => state.setConfig);
  const setFlags = useFeatureFlagStore((state) => state.setFlags);

  const runStartupSequence = useCallback(
    async (force = false) => {
      if (startupInFlightRef.current) {
        return startupInFlightRef.current;
      }

      const isRestricted = deviceStatusRef.current?.allowed === false;
      const withinCooldown =
        lastRegisteredAtRef.current > 0 &&
        Date.now() - lastRegisteredAtRef.current < FOREGROUND_REFRESH_COOLDOWN_MS;
      if (!force && !isRestricted && withinCooldown) {
        return;
      }

      const sequencePromise = (async () => {
        try {
          // 1. Register/reconcile device identity first so reinstalls bind to existing deviceKey before status check
          const regRes = await registerDevice(undefined, 1).catch(() => null);

          // 2. Check device status & lifecycle constraints
          const statusResult = await checkDeviceStatus(installationId);
          deviceStatusRef.current = statusResult;
          setDeviceStatus(statusResult);
          if (regRes !== null) {
            lastRegisteredAtRef.current = Date.now();
          }

          // 3. Fetch remote config, feature flags, and announcements in parallel
          const [configRes, flagsRes] = await Promise.allSettled([
            fetchRemoteConfig(),
            fetchFeatureFlags(),
            fetchAnnouncements(),
          ]);

          if (configRes.status === 'fulfilled' && configRes.value) {
            setConfig(configRes.value);
          }
          if (flagsRes.status === 'fulfilled' && flagsRes.value) {
            setFlags(flagsRes.value);
          }

          // 4. Trigger silent Splitwise sync in background
          SplitwiseSyncService.getInstance().syncWithCloud().catch(() => {});
        } catch {
          // Offline resilience: allow normal app usage
          const fallback: DeviceStatusResult = {
            allowed: true,
            blocked: false,
            maintenanceMode: false,
            forceUpdate: false,
            minimumVersion: '1.0.0',
            status: 'ACTIVE',
          };
          deviceStatusRef.current = fallback;
          setDeviceStatus(fallback);
        }
      })().finally(() => {
        startupInFlightRef.current = null;
      });

      startupInFlightRef.current = sequencePromise;
      return sequencePromise;
    },
    [installationId, setConfig, setFlags]
  );

  const forceRefreshStatus = useCallback(() => runStartupSequence(true), [runStartupSequence]);

  useEffect(() => {
    const cleanupNetwork = initNetworkMonitoring();
    runStartupSequence(true);

    // Automatically re-evaluate device status when user returns to app (with cooldown unless restricted)
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        runStartupSequence(false);
      }
    });

    return () => {
      subscription.remove();
      cleanupNetwork();
    };
  }, [runStartupSequence]);

  return (
    <BackendContext.Provider
      value={{
        installationId,
        deviceStatus,
        refreshStatus: forceRefreshStatus,
      }}
    >
      <View style={styles.container}>
        {children}
        {deviceStatus?.blocked && <FullScreenBlockedScreen onRetry={forceRefreshStatus} />}
        {!deviceStatus?.blocked && deviceStatus?.maintenanceMode && (
          <MaintenanceScreen onRetry={forceRefreshStatus} />
        )}
        {!deviceStatus?.blocked && !deviceStatus?.maintenanceMode && deviceStatus?.forceUpdate && (
          <ForceUpdateScreen minimumVersion={deviceStatus.minimumVersion} />
        )}
      </View>
    </BackendContext.Provider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
