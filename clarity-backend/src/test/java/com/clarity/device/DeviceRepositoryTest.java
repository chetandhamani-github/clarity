package com.clarity.device;

import com.clarity.common.config.JpaConfig;
import com.clarity.device.entity.Device;
import com.clarity.device.entity.DeviceStatus;
import com.clarity.device.repository.DeviceRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@DataJpaTest
@Import(JpaConfig.class)
@ActiveProfiles("test")
class DeviceRepositoryTest {

    @Autowired
    private DeviceRepository deviceRepository;

    @Test
    @DisplayName("allows multiple legacy devices with null deviceKey and computes user/install metrics")
    void shouldComputeDeduplicatedUserAndInstallationCounts() {
        UUID userId = UUID.randomUUID();

        Device legacy1 = Device.builder()
                .installationId("legacy-install-1")
                .platform("android")
                .status(DeviceStatus.ACTIVE)
                .installCount(1)
                .lastSeen(Instant.now())
                .build();

        Device legacy2 = Device.builder()
                .installationId("legacy-install-2")
                .platform("android")
                .status(DeviceStatus.ACTIVE)
                .installCount(1)
                .lastSeen(Instant.now())
                .build();

        Device multiReinstallDevice = Device.builder()
                .installationId("reinstall-install-10")
                .deviceKey("a".repeat(64))
                .platform("android")
                .status(DeviceStatus.ACTIVE)
                .installCount(10)
                .anonymousUserId("anon-shared-1")
                .lastSeen(Instant.now())
                .build();

        Device linkedPhone1 = Device.builder()
                .installationId("user-phone-1")
                .deviceKey("b".repeat(64))
                .platform("android")
                .status(DeviceStatus.ACTIVE)
                .installCount(2)
                .userId(userId)
                .lastSeen(Instant.now())
                .build();

        Device linkedPhone2 = Device.builder()
                .installationId("user-phone-2")
                .deviceKey("c".repeat(64))
                .platform("ios")
                .status(DeviceStatus.ACTIVE)
                .installCount(1)
                .userId(userId)
                .lastSeen(Instant.now())
                .build();

        deviceRepository.save(legacy1);
        deviceRepository.save(legacy2);
        deviceRepository.save(multiReinstallDevice);
        deviceRepository.save(linkedPhone1);
        deviceRepository.save(linkedPhone2);
        deviceRepository.flush();

        assertThat(deviceRepository.count()).isEqualTo(5);
        assertThat(deviceRepository.sumTotalInstallations()).isEqualTo(15);
        assertThat(deviceRepository.countByUserIdIsNotNull()).isEqualTo(2);
        // legacy1 (1) + legacy2 (1) + multiReinstallDevice (1) + linkedPhone1 & linkedPhone2 sharing userId (1) = 4
        assertThat(deviceRepository.countUniqueUsers()).isEqualTo(4);
        assertThat(deviceRepository.findByDeviceKey("a".repeat(64))).isPresent();
    }
}
