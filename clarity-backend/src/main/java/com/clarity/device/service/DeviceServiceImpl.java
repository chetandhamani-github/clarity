package com.clarity.device.service;

import com.clarity.auth.entity.User;
import com.clarity.auth.entity.UserSession;
import com.clarity.auth.repository.UserRepository;
import com.clarity.auth.repository.UserSessionRepository;
import com.clarity.auth.service.SessionTokenHasher;
import com.clarity.device.dto.DeviceRegistrationRequest;
import com.clarity.device.dto.DeviceRegistrationResponse;
import com.clarity.device.dto.DeviceStatusResponse;
import com.clarity.device.entity.Device;
import com.clarity.device.entity.DeviceStatus;
import com.clarity.device.repository.DeviceRepository;
import com.clarity.exception.ResourceNotFoundException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Slf4j
@Service
public class DeviceServiceImpl implements DeviceService {

    private static final int MAX_UPSERT_ATTEMPTS = 2;

    private final DeviceRepository deviceRepository;
    private final ObjectProvider<UserRepository> userRepositoryProvider;
    private final ObjectProvider<PlatformTransactionManager> transactionManagerProvider;
    private ObjectProvider<UserSessionRepository> userSessionRepositoryProvider;

    @Autowired
    public void setUserSessionRepositoryProvider(ObjectProvider<UserSessionRepository> provider) {
        this.userSessionRepositoryProvider = provider;
    }

    @Autowired
    public DeviceServiceImpl(
            DeviceRepository deviceRepository,
            ObjectProvider<UserRepository> userRepositoryProvider,
            ObjectProvider<PlatformTransactionManager> transactionManagerProvider) {
        this.deviceRepository = deviceRepository;
        this.userRepositoryProvider = userRepositoryProvider;
        this.transactionManagerProvider = transactionManagerProvider;
    }

    public DeviceServiceImpl(DeviceRepository deviceRepository) {
        this(deviceRepository, null, null);
    }

    @Override
    public DeviceRegistrationResponse registerDevice(DeviceRegistrationRequest request) {
        return registerDevice(request, null);
    }

    @Override
    public DeviceRegistrationResponse registerDevice(DeviceRegistrationRequest request, String authHeader) {
        PlatformTransactionManager txManager = transactionManagerProvider != null
                ? transactionManagerProvider.getIfAvailable()
                : null;

        if (txManager == null) {
            return performDeviceUpsert(request, authHeader);
        }

        TransactionTemplate txTemplate = new TransactionTemplate(txManager);
        DataIntegrityViolationException lastException = null;
        for (int attempt = 1; attempt <= MAX_UPSERT_ATTEMPTS; attempt++) {
            try {
                DeviceRegistrationResponse response = txTemplate.execute(
                        status -> performDeviceUpsert(request, authHeader));
                if (response != null) {
                    return response;
                }
            } catch (DataIntegrityViolationException ex) {
                lastException = ex;
                log.warn("Concurrent device registration conflict on attempt {} for installationId={}: {}",
                        attempt, request.getInstallationId(), ex.getMessage());
            }
        }
        throw lastException;
    }

    protected DeviceRegistrationResponse performDeviceUpsert(DeviceRegistrationRequest request, String authHeader) {
        String installationId = request.getInstallationId().trim();
        String deviceKey = trimToNull(request.getDeviceKey());
        String anonymousUserId = trimToNull(request.getAnonymousUserId());
        UUID authenticatedUserId = resolveAuthenticatedUserId(authHeader);
        Instant now = Instant.now();

        log.info("Processing device registration for installationId={}, hasDeviceKey={}",
                installationId, deviceKey != null);

        Optional<Device> byKey = deviceKey != null ? deviceRepository.findByDeviceKey(deviceKey) : Optional.empty();
        Optional<Device> byInstall = deviceRepository.findByInstallationId(installationId);

        Device device;
        if (byKey.isPresent()) {
            device = byKey.get();
            if (byInstall.isPresent() && !byInstall.get().getId().equals(device.getId())) {
                Device staleInstallRow = byInstall.get();
                boolean sameOwner = staleInstallRow.getUserId() == null
                        || staleInstallRow.getUserId().equals(authenticatedUserId)
                        || (device.getUserId() != null && device.getUserId().equals(staleInstallRow.getUserId()));
                if (sameOwner) {
                    mergeDuplicateDevice(device, staleInstallRow);
                    deviceRepository.delete(staleInstallRow);
                    deviceRepository.flush();
                    device.setInstallationId(installationId);
                } else {
                    log.warn("Skipped merging stale install row {} owned by a different user", staleInstallRow.getId());
                }
            } else if (!installationId.equals(device.getInstallationId())) {
                int currentCount = device.getInstallCount() != null ? device.getInstallCount() : 1;
                device.setInstallCount(currentCount + 1);
                device.setInstallationId(installationId);
                log.info("Reconciled reinstall for deviceKey={}, new installationId={}, installCount={}",
                        deviceKey, installationId, device.getInstallCount());
            } else if (device.getInstallCount() == null) {
                device.setInstallCount(1);
            }
            applyTelemetry(device, request, deviceKey, anonymousUserId, authenticatedUserId, now);
        } else if (byInstall.isPresent()) {
            device = byInstall.get();
            if (device.getInstallCount() == null) {
                device.setInstallCount(1);
            }
            applyTelemetry(device, request, deviceKey, anonymousUserId, authenticatedUserId, now);
            log.info("Updated existing device: {} (ID: {})", device.getInstallationId(), device.getId());
        } else {
            device = Device.builder()
                    .installationId(installationId)
                    .deviceKey(deviceKey)
                    .platform(trimToNull(request.getPlatform()))
                    .appVersion(trimToNull(request.getAppVersion()))
                    .buildNumber(trimToNull(request.getBuildNumber()))
                    .deviceModel(trimToNull(request.getDeviceModel()))
                    .deviceName(trimToNull(request.getDeviceName()))
                    .installCount(1)
                    .anonymousUserId(anonymousUserId)
                    .userId(authenticatedUserId)
                    .status(DeviceStatus.ACTIVE)
                    .lastSeen(now)
                    .build();
            log.info("Creating new device registration for installationId={}", installationId);
        }

        Device savedDevice = deviceRepository.save(device);
        int effectiveInstallCount = savedDevice.getInstallCount() != null ? savedDevice.getInstallCount() : 1;

        return DeviceRegistrationResponse.builder()
                .success(true)
                .deviceId(savedDevice.getId())
                .status(savedDevice.getStatus())
                .installCount(effectiveInstallCount)
                .build();
    }

    @Override
    @Transactional(readOnly = true)
    public DeviceStatusResponse getDeviceStatus(String installationId) {
        return getDeviceStatus(installationId, null);
    }

    @Override
    @Transactional(readOnly = true)
    public DeviceStatusResponse getDeviceStatus(String installationId, String deviceKey) {
        String normalizedInstallId = trimToNull(installationId);
        String normalizedDeviceKey = trimToNull(deviceKey);

        log.debug("Fetching device status for installationId={}", normalizedInstallId);
        Optional<Device> byKey = normalizedDeviceKey != null
                ? deviceRepository.findByDeviceKey(normalizedDeviceKey)
                : Optional.empty();
        Optional<Device> byInstall = normalizedInstallId != null
                ? deviceRepository.findByInstallationId(normalizedInstallId)
                : Optional.empty();

        if (byKey.isPresent() && byInstall.isPresent()) {
            DeviceStatus effectiveStatus = mergeStatus(byKey.get().getStatus(), byInstall.get().getStatus());
            return DeviceStatusResponse.builder()
                    .status(effectiveStatus)
                    .build();
        }

        Device device = byKey.or(() -> byInstall).orElseThrow(
                () -> new ResourceNotFoundException("Device", "installationId", installationId));

        return DeviceStatusResponse.builder()
                .status(device.getStatus())
                .build();
    }

    private void mergeDuplicateDevice(Device canonical, Device duplicate) {
        canonical.setStatus(mergeStatus(canonical.getStatus(), duplicate.getStatus()));
        if (canonical.getUserId() == null && duplicate.getUserId() != null) {
            canonical.setUserId(duplicate.getUserId());
        }
        if (canonical.getAnonymousUserId() == null && duplicate.getAnonymousUserId() != null) {
            canonical.setAnonymousUserId(duplicate.getAnonymousUserId());
        }
        int canonicalCount = canonical.getInstallCount() != null ? canonical.getInstallCount() : 1;
        int duplicateCount = duplicate.getInstallCount() != null ? duplicate.getInstallCount() : 1;
        canonical.setInstallCount(canonicalCount + duplicateCount);
    }

    private static DeviceStatus mergeStatus(DeviceStatus a, DeviceStatus b) {
        if (a == DeviceStatus.BLOCKED || b == DeviceStatus.BLOCKED) {
            return DeviceStatus.BLOCKED;
        }
        if (a == DeviceStatus.SUSPENDED || b == DeviceStatus.SUSPENDED) {
            return DeviceStatus.SUSPENDED;
        }
        return DeviceStatus.ACTIVE;
    }

    private void applyTelemetry(
            Device device,
            DeviceRegistrationRequest request,
            String deviceKey,
            String anonymousUserId,
            UUID authenticatedUserId,
            Instant now) {
        device.setLastSeen(now);
        if (deviceKey != null && device.getDeviceKey() == null) {
            device.setDeviceKey(deviceKey);
        }
        String platform = trimToNull(request.getPlatform());
        if (platform != null) {
            device.setPlatform(platform);
        }
        String appVersion = trimToNull(request.getAppVersion());
        if (appVersion != null) {
            device.setAppVersion(appVersion);
        }
        String buildNumber = trimToNull(request.getBuildNumber());
        if (buildNumber != null) {
            device.setBuildNumber(buildNumber);
        }
        String deviceModel = trimToNull(request.getDeviceModel());
        if (deviceModel != null) {
            device.setDeviceModel(deviceModel);
        }
        String deviceName = trimToNull(request.getDeviceName());
        if (deviceName != null) {
            device.setDeviceName(deviceName);
        }
        if (anonymousUserId != null) {
            device.setAnonymousUserId(anonymousUserId);
        }
        if (authenticatedUserId != null) {
            if (device.getUserId() == null || device.getUserId().equals(authenticatedUserId)) {
                device.setUserId(authenticatedUserId);
            } else {
                log.warn("Skipped rebinding device {} already linked to another user", device.getId());
            }
        }
    }

    private UUID resolveAuthenticatedUserId(String authHeader) {
        String token = extractBearerToken(authHeader);
        if (token == null) {
            return null;
        }
        UserSessionRepository sessionRepo = userSessionRepositoryProvider != null
                ? userSessionRepositoryProvider.getIfAvailable()
                : null;
        if (sessionRepo != null) {
            String tokenHash = SessionTokenHasher.sha256Hex(token);
            Optional<UserSession> sessionOpt =
                    sessionRepo.findByTokenHashAndRevokedAtIsNullAndExpiresAtAfter(tokenHash, Instant.now());
            if (sessionOpt.isPresent()) {
                return sessionOpt.get().getUserId();
            }
        }
        if (userRepositoryProvider == null) {
            return null;
        }
        UserRepository userRepository = userRepositoryProvider.getIfAvailable();
        if (userRepository == null) {
            return null;
        }
        return userRepository.findByAuthToken(token)
                .map(User::getId)
                .orElse(null);
    }

    private static String extractBearerToken(String authHeader) {
        String trimmed = trimToNull(authHeader);
        if (trimmed == null) {
            return null;
        }
        if (trimmed.startsWith("Bearer ")) {
            return trimToNull(trimmed.substring(7));
        }
        return trimmed;
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
