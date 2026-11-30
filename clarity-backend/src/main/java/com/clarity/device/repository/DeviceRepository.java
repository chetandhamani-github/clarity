package com.clarity.device.repository;

import com.clarity.device.entity.Device;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface DeviceRepository extends JpaRepository<Device, UUID> {

    Optional<Device> findByInstallationId(String installationId);

    Optional<Device> findByDeviceKey(String deviceKey);

    List<Device> findByAnonymousUserId(String anonymousUserId);

    List<Device> findByUserId(UUID userId);

    boolean existsByInstallationId(String installationId);

    Page<Device> findAllByOrderByLastSeenDesc(Pageable pageable);

    long countByLastSeenAfter(Instant timestamp);

    long countByUserIdIsNotNull();

    @Query("SELECT COALESCE(SUM(COALESCE(d.installCount, 1)), 0) FROM Device d")
    long sumTotalInstallations();

    @Query("SELECT COUNT(DISTINCT COALESCE(CAST(d.userId AS string), d.anonymousUserId, d.deviceKey, d.installationId)) FROM Device d")
    long countUniqueUsers();
}
