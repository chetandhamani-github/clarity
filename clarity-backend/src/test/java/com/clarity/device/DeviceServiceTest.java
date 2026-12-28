package com.clarity.device;

import com.clarity.device.dto.DeviceRegistrationRequest;
import com.clarity.device.dto.DeviceRegistrationResponse;
import com.clarity.device.dto.DeviceStatusResponse;
import com.clarity.device.entity.Device;
import com.clarity.device.entity.DeviceStatus;
import com.clarity.device.repository.DeviceRepository;
import com.clarity.device.service.DeviceServiceImpl;
import com.clarity.exception.ResourceNotFoundException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class DeviceServiceTest {

    @Mock
    private DeviceRepository deviceRepository;

    @InjectMocks
    private DeviceServiceImpl deviceService;

    private Device existingDevice;
    private UUID deviceId;

    @BeforeEach
    void setUp() {
        deviceId = UUID.randomUUID();
        existingDevice = Device.builder()
                .id(deviceId)
                .installationId("inst-12345")
                .platform("android")
                .appVersion("1.0.0")
                .deviceName("Pixel 8")
                .status(DeviceStatus.ACTIVE)
                .createdAt(Instant.now().minusSeconds(3600))
                .updatedAt(Instant.now().minusSeconds(3600))
                .lastSeen(Instant.now().minusSeconds(3600))
                .build();
    }

    @Test
    @DisplayName("registerDevice creates new device when installationId does not exist")
    void shouldRegisterNewDevice() {
        DeviceRegistrationRequest request = DeviceRegistrationRequest.builder()
                .installationId("inst-new-999")
                .platform("ios")
                .appVersion("1.1.0")
                .deviceName("iPhone 15 Pro")
                .build();

        UUID newId = UUID.randomUUID();
        when(deviceRepository.findByInstallationId("inst-new-999")).thenReturn(Optional.empty());
        when(deviceRepository.save(any(Device.class))).thenAnswer(invocation -> {
            Device d = invocation.getArgument(0);
            d.setId(newId);
            return d;
        });

        DeviceRegistrationResponse response = deviceService.registerDevice(request);

        assertNotNull(response);
        assertTrue(response.isSuccess());
        assertEquals(newId, response.getDeviceId());

        ArgumentCaptor<Device> captor = ArgumentCaptor.forClass(Device.class);
        verify(deviceRepository).save(captor.capture());
        Device saved = captor.getValue();
        assertEquals("inst-new-999", saved.getInstallationId());
        assertEquals("ios", saved.getPlatform());
        assertEquals("1.1.0", saved.getAppVersion());
        assertEquals(DeviceStatus.ACTIVE, saved.getStatus());
        assertNotNull(saved.getLastSeen());
    }

    @Test
    @DisplayName("registerDevice updates existing device when installationId exists")
    void shouldUpdateExistingDevice() {
        DeviceRegistrationRequest request = DeviceRegistrationRequest.builder()
                .installationId("inst-12345")
                .platform("android")
                .appVersion("1.2.0")
                .deviceName("Pixel 8 Pro")
                .build();

        when(deviceRepository.findByInstallationId("inst-12345")).thenReturn(Optional.of(existingDevice));
        when(deviceRepository.save(any(Device.class))).thenReturn(existingDevice);

        DeviceRegistrationResponse response = deviceService.registerDevice(request);

        assertNotNull(response);
        assertTrue(response.isSuccess());
        assertEquals(deviceId, response.getDeviceId());

        ArgumentCaptor<Device> captor = ArgumentCaptor.forClass(Device.class);
        verify(deviceRepository).save(captor.capture());
        Device saved = captor.getValue();
        assertEquals("1.2.0", saved.getAppVersion());
        assertEquals("Pixel 8 Pro", saved.getDeviceName());
    }

    @Test
    @DisplayName("getDeviceStatus returns status when device exists")
    void shouldReturnDeviceStatusWhenFound() {
        when(deviceRepository.findByInstallationId("inst-12345")).thenReturn(Optional.of(existingDevice));

        DeviceStatusResponse response = deviceService.getDeviceStatus("inst-12345");

        assertNotNull(response);
        assertEquals(DeviceStatus.ACTIVE, response.getStatus());
    }

    @Test
    @DisplayName("getDeviceStatus throws ResourceNotFoundException when device does not exist")
    void shouldThrowNotFoundWhenDeviceMissing() {
        when(deviceRepository.findByInstallationId("inst-missing")).thenReturn(Optional.empty());

        assertThrows(ResourceNotFoundException.class, () -> deviceService.getDeviceStatus("inst-missing"));
    }

    @Test
    @DisplayName("registerDevice deduplicates reinstalls by deviceKey, increments installCount, and preserves BLOCKED status")
    void shouldDeduplicateReinstallsByDeviceKeyAndPreserveStatus() {
        existingDevice.setDeviceKey("device-key-abcdef1234567890");
        existingDevice.setInstallCount(2);
        existingDevice.setStatus(DeviceStatus.BLOCKED);

        DeviceRegistrationRequest request = DeviceRegistrationRequest.builder()
                .installationId("inst-reinstall-999")
                .deviceKey("device-key-abcdef1234567890")
                .anonymousUserId("anon-user-1234")
                .platform("android")
                .appVersion("1.3.0")
                .buildNumber("12")
                .deviceModel("Pixel 8")
                .deviceName("Pixel 8")
                .build();

        when(deviceRepository.findByDeviceKey("device-key-abcdef1234567890"))
                .thenReturn(Optional.of(existingDevice));
        when(deviceRepository.findByInstallationId("inst-reinstall-999"))
                .thenReturn(Optional.empty());
        when(deviceRepository.save(any(Device.class))).thenAnswer(inv -> inv.getArgument(0));

        DeviceRegistrationResponse response = deviceService.registerDevice(request);

        assertTrue(response.isSuccess());
        assertEquals(deviceId, response.getDeviceId());
        assertEquals(DeviceStatus.BLOCKED, response.getStatus());
        assertEquals(3, response.getInstallCount());
        assertEquals("inst-reinstall-999", existingDevice.getInstallationId());
        assertEquals("anon-user-1234", existingDevice.getAnonymousUserId());
        assertEquals("12", existingDevice.getBuildNumber());
        assertEquals("Pixel 8", existingDevice.getDeviceModel());
    }

    @Test
    @DisplayName("registerDevice attaches deviceKey to legacy installation without incrementing installCount")
    void shouldAttachDeviceKeyToLegacyInstallation() {
        existingDevice.setDeviceKey(null);
        existingDevice.setInstallCount(1);

        DeviceRegistrationRequest request = DeviceRegistrationRequest.builder()
                .installationId("inst-12345")
                .deviceKey("device-key-abcdef1234567890")
                .platform("android")
                .appVersion("1.2.0")
                .build();

        when(deviceRepository.findByDeviceKey("device-key-abcdef1234567890"))
                .thenReturn(Optional.empty());
        when(deviceRepository.findByInstallationId("inst-12345"))
                .thenReturn(Optional.of(existingDevice));
        when(deviceRepository.save(any(Device.class))).thenAnswer(inv -> inv.getArgument(0));

        DeviceRegistrationResponse response = deviceService.registerDevice(request);

        assertTrue(response.isSuccess());
        assertEquals(deviceId, response.getDeviceId());
        assertEquals(1, response.getInstallCount());
        assertEquals("device-key-abcdef1234567890", existingDevice.getDeviceKey());
    }

    @Test
    @DisplayName("registerDevice merges duplicate unkeyed row when reconciling by deviceKey")
    void shouldMergeDuplicateUnkeyedRowDuringReconciliation() {
        existingDevice.setDeviceKey("device-key-abcdef1234567890");
        existingDevice.setInstallCount(1);

        Device staleRow = Device.builder()
                .id(UUID.randomUUID())
                .installationId("inst-new-collision")
                .status(DeviceStatus.SUSPENDED)
                .installCount(1)
                .anonymousUserId("anon-from-stale")
                .build();

        DeviceRegistrationRequest request = DeviceRegistrationRequest.builder()
                .installationId("inst-new-collision")
                .deviceKey("device-key-abcdef1234567890")
                .platform("android")
                .appVersion("1.2.0")
                .build();

        when(deviceRepository.findByDeviceKey("device-key-abcdef1234567890"))
                .thenReturn(Optional.of(existingDevice));
        when(deviceRepository.findByInstallationId("inst-new-collision"))
                .thenReturn(Optional.of(staleRow));
        when(deviceRepository.save(any(Device.class))).thenAnswer(inv -> inv.getArgument(0));

        DeviceRegistrationResponse response = deviceService.registerDevice(request);

        verify(deviceRepository).delete(staleRow);
        verify(deviceRepository).flush();
        assertEquals(deviceId, response.getDeviceId());
        assertEquals(DeviceStatus.SUSPENDED, response.getStatus());
        assertEquals(2, response.getInstallCount());
        assertEquals("inst-new-collision", existingDevice.getInstallationId());
        assertEquals("anon-from-stale", existingDevice.getAnonymousUserId());
    }

    @Test
    @DisplayName("getDeviceStatus falls back to deviceKey when installationId is not yet registered")
    void shouldFallbackToDeviceKeyForStatusCheck() {
        existingDevice.setStatus(DeviceStatus.BLOCKED);
        when(deviceRepository.findByInstallationId("brand-new-install")).thenReturn(Optional.empty());
        when(deviceRepository.findByDeviceKey("device-key-abcdef1234567890"))
                .thenReturn(Optional.of(existingDevice));

        DeviceStatusResponse response = deviceService.getDeviceStatus(
                "brand-new-install",
                "device-key-abcdef1234567890"
        );

        assertEquals(DeviceStatus.BLOCKED, response.getStatus());
    }

    @Test
    @DisplayName("getDeviceStatus returns more restrictive status when installationId and deviceKey match different rows")
    void shouldReturnMostRestrictiveStatusAcrossKeyAndInstallRows() {
        Device activeInstallRow = Device.builder()
                .id(UUID.randomUUID())
                .installationId("shared-install-id")
                .status(DeviceStatus.ACTIVE)
                .build();
        Device blockedKeyRow = Device.builder()
                .id(UUID.randomUUID())
                .installationId("older-install-id")
                .deviceKey("device-key-abcdef1234567890")
                .status(DeviceStatus.BLOCKED)
                .build();

        when(deviceRepository.findByDeviceKey("device-key-abcdef1234567890"))
                .thenReturn(Optional.of(blockedKeyRow));
        when(deviceRepository.findByInstallationId("shared-install-id"))
                .thenReturn(Optional.of(activeInstallRow));

        DeviceStatusResponse response = deviceService.getDeviceStatus(
                "shared-install-id",
                "device-key-abcdef1234567890"
        );

        assertEquals(DeviceStatus.BLOCKED, response.getStatus());
    }
}
