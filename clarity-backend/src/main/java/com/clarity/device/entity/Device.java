package com.clarity.device.entity;

import jakarta.persistence.*;
import lombok.*;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.data.annotation.LastModifiedDate;
import org.springframework.data.jpa.domain.support.AuditingEntityListener;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "devices", indexes = {
        @Index(name = "idx_devices_installation_id", columnList = "installation_id"),
        @Index(name = "uq_devices_device_key", columnList = "device_key", unique = true),
        @Index(name = "idx_devices_anonymous_user_id", columnList = "anonymous_user_id"),
        @Index(name = "idx_devices_user_id", columnList = "user_id"),
        @Index(name = "idx_devices_status", columnList = "status")
})
@EntityListeners(AuditingEntityListener.class)
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
@ToString
public class Device {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "installation_id", nullable = false, unique = true, length = 255)
    private String installationId;

    @Column(name = "device_key", unique = true, length = 128)
    private String deviceKey;

    @Column(name = "platform", length = 50)
    private String platform;

    @Column(name = "app_version", length = 50)
    private String appVersion;

    @Column(name = "build_number", length = 50)
    private String buildNumber;

    @Column(name = "device_model", length = 255)
    private String deviceModel;

    @Column(name = "device_name", length = 255)
    private String deviceName;

    @Column(name = "install_count")
    @Builder.Default
    private Integer installCount = 1;

    @Column(name = "anonymous_user_id", length = 128)
    private String anonymousUserId;

    @Column(name = "user_id")
    private UUID userId;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 50)
    @Builder.Default
    private DeviceStatus status = DeviceStatus.ACTIVE;

    @CreatedDate
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @LastModifiedDate
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "last_seen", nullable = false)
    private Instant lastSeen;
}
