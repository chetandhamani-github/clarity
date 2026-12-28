package com.clarity.common.security;

import com.clarity.auth.repository.UserRepository;
import com.clarity.device.entity.Device;
import com.clarity.device.entity.DeviceStatus;
import com.clarity.device.repository.DeviceRepository;
import com.clarity.exception.ApiException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ApiProtectionInterceptorTest {

    private DeviceRepository deviceRepository;
    private UserRepository userRepository;
    private ApiProtectionInterceptor interceptor;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        deviceRepository = mock(DeviceRepository.class);
        userRepository = mock(UserRepository.class);

        ObjectProvider<DeviceRepository> deviceProvider = mock(ObjectProvider.class);
        when(deviceProvider.getIfAvailable()).thenReturn(deviceRepository);

        ObjectProvider<UserRepository> userProvider = mock(ObjectProvider.class);
        when(userProvider.getIfAvailable()).thenReturn(userRepository);

        interceptor = new ApiProtectionInterceptor(deviceProvider, userProvider, true);
    }

    @Test
    @DisplayName("AI endpoint rejects unauthenticated request without X-Installation-Id")
    void shouldRejectMissingCredentialsForAi() {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        MockHttpServletResponse res = new MockHttpServletResponse();

        assertThatThrownBy(() -> interceptor.preHandle(req, res, new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("AI endpoint rejects blocked device")
    void shouldRejectBlockedDevice() {
        Device blocked = Device.builder()
                .installationId("blocked-install-123")
                .status(DeviceStatus.BLOCKED)
                .build();
        when(deviceRepository.findByInstallationId("blocked-install-123")).thenReturn(Optional.of(blocked));

        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/categorize");
        req.addHeader("X-Installation-Id", "blocked-install-123");
        MockHttpServletResponse res = new MockHttpServletResponse();

        assertThatThrownBy(() -> interceptor.preHandle(req, res, new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    @DisplayName("AI endpoint enforces per-client rate limit with 429")
    void shouldRateLimitExcessiveAiCalls() {
        when(deviceRepository.findByInstallationId("valid-install-123")).thenReturn(Optional.empty());

        for (int i = 0; i < 30; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
            req.addHeader("X-Installation-Id", "valid-install-123");
            assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        }

        MockHttpServletRequest overLimitReq = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        overLimitReq.addHeader("X-Installation-Id", "valid-install-123");
        MockHttpServletResponse overLimitRes = new MockHttpServletResponse();

        assertThatThrownBy(() -> interceptor.preHandle(overLimitReq, overLimitRes, new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    @DisplayName("AI endpoint rejects invalid Bearer token even when X-Installation-Id is present")
    void shouldRejectInvalidBearerToken() {
        when(userRepository.findByAuthToken("bad-token")).thenReturn(Optional.empty());

        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        req.addHeader("X-Installation-Id", "valid-install-123");
        req.addHeader("Authorization", "Bearer bad-token");
        MockHttpServletResponse res = new MockHttpServletResponse();

        assertThatThrownBy(() -> interceptor.preHandle(req, res, new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("AI endpoint enforces per-IP ceiling across rotated X-Installation-Id headers")
    void shouldRateLimitAiByIpAcrossRotatedInstallationIds() {
        when(deviceRepository.findByInstallationId(org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(Optional.empty());

        for (int i = 0; i < 45; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
            req.setRemoteAddr("198.51.100.42");
            req.addHeader("X-Installation-Id", "rotated-install-" + i);
            assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        }

        MockHttpServletRequest blockedReq = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        blockedReq.setRemoteAddr("198.51.100.42");
        blockedReq.addHeader("X-Installation-Id", "rotated-install-999");

        assertThatThrownBy(() -> interceptor.preHandle(blockedReq, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    @DisplayName("AI endpoint ignores spoofed X-Forwarded-For from direct untrusted client IP")
    void shouldIgnoreSpoofedForwardedForFromPublicRemoteAddr() {
        when(deviceRepository.findByInstallationId(org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(Optional.empty());

        for (int i = 0; i < 45; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
            req.setRemoteAddr("203.0.113.77");
            req.addHeader("X-Forwarded-For", "198.51.100." + i);
            req.addHeader("X-Installation-Id", "spoof-install-" + i);
            assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        }

        MockHttpServletRequest blockedReq = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        blockedReq.setRemoteAddr("203.0.113.77");
        blockedReq.addHeader("X-Forwarded-For", "198.51.100.250");
        blockedReq.addHeader("X-Installation-Id", "spoof-install-final");

        assertThatThrownBy(() -> interceptor.preHandle(blockedReq, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    @DisplayName("AI endpoint rejects BLOCKED device identified by X-Device-Key even with new installation ID")
    void shouldRejectBlockedDeviceByDeviceKeyAfterReinstall() {
        Device blocked = Device.builder()
                .installationId("old-install-123")
                .deviceKey("device-key-abcdef1234567890")
                .status(DeviceStatus.BLOCKED)
                .build();
        when(deviceRepository.findByInstallationId("reinstalled-install-456")).thenReturn(Optional.empty());
        when(deviceRepository.findByDeviceKey("device-key-abcdef1234567890")).thenReturn(Optional.of(blocked));

        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        req.addHeader("X-Installation-Id", "reinstalled-install-456");
        req.addHeader("X-Device-Key", "device-key-abcdef1234567890");
        MockHttpServletResponse res = new MockHttpServletResponse();

        assertThatThrownBy(() -> interceptor.preHandle(req, res, new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    @DisplayName("AI endpoint rate-limits by X-Device-Key even when installation ID rotates")
    void shouldRateLimitByDeviceKeyAcrossRotatedInstallationIds() {
        when(deviceRepository.findByInstallationId(org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(Optional.empty());
        when(deviceRepository.findByDeviceKey("shared-device-key-123456"))
                .thenReturn(Optional.empty());

        for (int i = 0; i < 30; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
            req.setRemoteAddr("198.51.100." + (10 + i));
            req.addHeader("X-Installation-Id", "install-iter-" + i);
            req.addHeader("X-Device-Key", "shared-device-key-123456");
            assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        }

        MockHttpServletRequest overLimitReq = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        overLimitReq.setRemoteAddr("198.51.100.250");
        overLimitReq.addHeader("X-Installation-Id", "install-iter-31");
        overLimitReq.addHeader("X-Device-Key", "shared-device-key-123456");

        assertThatThrownBy(() -> interceptor.preHandle(overLimitReq, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    @DisplayName("Admin login endpoint rate-limits brute force attempts at 10 per minute per IP")
    void shouldRateLimitAdminLoginAttemptsByIp() {
        for (int i = 0; i < 10; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/admin/auth/login");
            req.setRemoteAddr("198.51.100.99");
            assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        }

        MockHttpServletRequest blockedReq = new MockHttpServletRequest("POST", "/api/v1/admin/auth/login");
        blockedReq.setRemoteAddr("198.51.100.99");
        assertThatThrownBy(() -> interceptor.preHandle(blockedReq, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    @DisplayName("Device endpoints allow multiple distinct devices behind the same shared IP")
    void shouldAllowManyDistinctDevicesBehindSharedIp() {
        for (int i = 0; i < 40; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/devices/install-shared-" + i + "/status");
            req.setRemoteAddr("198.51.100.77");
            req.addHeader("X-Device-Key", String.format("device-key-shared-%08d", i));
            assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        }
    }

    @Test
    @DisplayName("Device endpoints enforce per-IP ceiling across rotated device keys")
    void shouldRateLimitDevicesByIpCeiling() {
        for (int i = 0; i < 120; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/devices/register");
            req.setRemoteAddr("198.51.100.88");
            req.addHeader("X-Device-Key", String.format("device-key-burst-%08d", i));
            assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        }

        MockHttpServletRequest blockedReq = new MockHttpServletRequest("POST", "/api/v1/devices/register");
        blockedReq.setRemoteAddr("198.51.100.88");
        blockedReq.addHeader("X-Device-Key", "device-key-burst-99999999");
        assertThatThrownBy(() -> interceptor.preHandle(blockedReq, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    @DisplayName("AI endpoint rate-limits valid Bearer token even when X-Device-Key rotates without X-Installation-Id")
    void shouldRateLimitAiByAuthTokenAcrossRotatedDeviceKeys() {
        com.clarity.auth.entity.User user = new com.clarity.auth.entity.User();
        when(userRepository.findByAuthToken("valid-user-token")).thenReturn(Optional.of(user));
        when(deviceRepository.findByDeviceKey(org.mockito.ArgumentMatchers.anyString())).thenReturn(Optional.empty());

        for (int i = 0; i < 30; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
            req.setRemoteAddr("198.51.100.55");
            req.addHeader("Authorization", "Bearer valid-user-token");
            req.addHeader("X-Device-Key", String.format("rotated-device-key-%08d", i));
            assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        }

        MockHttpServletRequest overLimitReq = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        overLimitReq.setRemoteAddr("198.51.100.55");
        overLimitReq.addHeader("Authorization", "Bearer valid-user-token");
        overLimitReq.addHeader("X-Device-Key", "rotated-device-key-99999999");

        assertThatThrownBy(() -> interceptor.preHandle(overLimitReq, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    @DisplayName("AI endpoint enforces per-IP ceiling across distinct Bearer tokens without X-Installation-Id")
    void shouldEnforceAiIpCeilingForBearerOnlyRequests() {
        com.clarity.auth.entity.User user = new com.clarity.auth.entity.User();
        when(userRepository.findByAuthToken(org.mockito.ArgumentMatchers.anyString())).thenReturn(Optional.of(user));

        for (int i = 0; i < 45; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
            req.setRemoteAddr("198.51.100.66");
            req.addHeader("Authorization", "Bearer token-" + i);
            assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        }

        MockHttpServletRequest blockedReq = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        blockedReq.setRemoteAddr("198.51.100.66");
        blockedReq.addHeader("Authorization", "Bearer token-999");

        assertThatThrownBy(() -> interceptor.preHandle(blockedReq, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }
}

