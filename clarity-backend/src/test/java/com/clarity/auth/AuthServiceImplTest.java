package com.clarity.auth;

import com.clarity.auth.dto.AuthResponse;
import com.clarity.auth.dto.GoogleAuthRequest;
import com.clarity.auth.dto.UserDTO;
import com.clarity.auth.entity.User;
import com.clarity.auth.entity.UserSession;
import com.clarity.auth.repository.UserRepository;
import com.clarity.auth.repository.UserSessionRepository;
import com.clarity.auth.service.AuthServiceImpl;
import com.clarity.auth.service.SessionTokenHasher;
import com.clarity.device.entity.Device;
import com.clarity.device.repository.DeviceRepository;
import com.clarity.exception.ApiException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AuthServiceImplTest {

    private static final String TEST_CLIENT_ID = "clarity-client-id.apps.googleusercontent.com";

    @Mock
    private UserRepository userRepository;

    private RestTemplate restTemplate;
    private AuthServiceImpl authService;
    private User existingUser;

    @BeforeEach
    void setUp() {
        restTemplate = mock(RestTemplate.class);
        authService = new AuthServiceImpl(userRepository, restTemplate, false, TEST_CLIENT_ID);
        existingUser = User.builder()
                .id(UUID.randomUUID())
                .email("alice@gmail.com")
                .name("Alice")
                .authToken("clr_existing_token")
                .status("ACTIVE")
                .createdAt(Instant.now())
                .updatedAt(Instant.now())
                .lastLoginAt(Instant.now())
                .build();
    }

    @Test
    @DisplayName("authenticateWithGoogle creates new user when Google tokeninfo verifies token")
    void shouldCreateNewUserWhenNotExists() {
        when(restTemplate.getForObject(contains("id_token=valid-token"), eq(Map.class)))
                .thenReturn(Map.of(
                        "email", "bob@gmail.com",
                        "email_verified", "true",
                        "name", "Bob",
                        "picture", "https://photo.jpg",
                        "sub", "google-sub-bob",
                        "aud", TEST_CLIENT_ID
                ));
        when(userRepository.findByEmail("bob@gmail.com")).thenReturn(Optional.empty());
        when(userRepository.save(any(User.class))).thenAnswer(invocation -> {
            User u = invocation.getArgument(0);
            u.setId(UUID.randomUUID());
            return u;
        });

        GoogleAuthRequest request = GoogleAuthRequest.builder()
                .idToken("valid-token")
                .email("spoofed@evil.com")
                .name("Ignored")
                .build();

        AuthResponse response = authService.authenticateWithGoogle(request);

        assertThat(response).isNotNull();
        assertThat(response.getToken()).startsWith("clr_");
        assertThat(response.getUser().getEmail()).isEqualTo("bob@gmail.com");
        assertThat(response.getUser().getName()).isEqualTo("Bob");
    }

    @Test
    @DisplayName("authenticateWithGoogle updates existing user and returns new token")
    void shouldUpdateExistingUser() {
        when(restTemplate.getForObject(contains("id_token=alice-token"), eq(Map.class)))
                .thenReturn(Map.of(
                        "email", "alice@gmail.com",
                        "email_verified", true,
                        "name", "Alice Updated",
                        "aud", TEST_CLIENT_ID
                ));
        when(userRepository.findByEmail("alice@gmail.com")).thenReturn(Optional.of(existingUser));
        when(userRepository.save(any(User.class))).thenAnswer(invocation -> invocation.getArgument(0));

        GoogleAuthRequest request = GoogleAuthRequest.builder()
                .idToken("alice-token")
                .email("alice@gmail.com")
                .name("Alice Updated")
                .build();

        AuthResponse response = authService.authenticateWithGoogle(request);

        assertThat(response).isNotNull();
        assertThat(response.getToken()).startsWith("clr_");
        assertThat(response.getUser().getName()).isEqualTo("Alice Updated");
    }

    @Test
    @DisplayName("authenticateWithGoogle rejects unverified token when fallback disabled")
    void shouldRejectUnverifiedTokenInStrictMode() {
        when(restTemplate.getForObject(contains("id_token=forged-token"), eq(Map.class)))
                .thenThrow(new RestClientException("400 Bad Request"));

        GoogleAuthRequest request = GoogleAuthRequest.builder()
                .idToken("forged-token")
                .email("victim@gmail.com")
                .name("Victim")
                .build();

        assertThatThrownBy(() -> authService.authenticateWithGoogle(request))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("authenticateWithGoogle rejects Google token with mismatched audience")
    void shouldRejectAudienceMismatch() {
        when(restTemplate.getForObject(contains("id_token=other-app-token"), eq(Map.class)))
                .thenReturn(Map.of(
                        "email", "bob@gmail.com",
                        "email_verified", "true",
                        "aud", "some-other-client-id"
                ));

        GoogleAuthRequest request = GoogleAuthRequest.builder()
                .idToken("other-app-token")
                .build();

        assertThatThrownBy(() -> authService.authenticateWithGoogle(request))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("audience");
    }

    @Test
    @DisplayName("authenticateWithGoogle allows fallback only when explicitly enabled")
    void shouldAllowFallbackOnlyWhenEnabled() {
        AuthServiceImpl devAuthService = new AuthServiceImpl(userRepository, restTemplate, true, "");
        when(userRepository.findByEmail("dev@gmail.com")).thenReturn(Optional.empty());
        when(userRepository.save(any(User.class))).thenAnswer(invocation -> {
            User u = invocation.getArgument(0);
            u.setId(UUID.randomUUID());
            return u;
        });

        GoogleAuthRequest request = GoogleAuthRequest.builder()
                .email("dev@gmail.com")
                .name("Dev User")
                .build();

        AuthResponse response = devAuthService.authenticateWithGoogle(request);
        assertThat(response.getUser().getEmail()).isEqualTo("dev@gmail.com");
    }

    @Test
    @DisplayName("getCurrentUser throws 401 when token invalid")
    void shouldThrowWhenTokenInvalid() {
        when(userRepository.findByAuthToken("invalid-token")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> authService.getCurrentUser("Bearer invalid-token"))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("Invalid or expired session token");
    }

    @Test
    @DisplayName("getCurrentUser returns user when token valid")
    void shouldReturnUserWhenTokenValid() {
        when(userRepository.findByAuthToken("valid-token")).thenReturn(Optional.of(existingUser));

        UserDTO userDTO = authService.getCurrentUser("Bearer valid-token");

        assertThat(userDTO.getEmail()).isEqualTo("alice@gmail.com");
    }

    @Test
    @DisplayName("authenticateWithGoogle links matching device and anonymous user devices to signed-in user")
    @SuppressWarnings("unchecked")
    void shouldLinkDeviceToUserOnGoogleAuth() {
        DeviceRepository deviceRepo = mock(DeviceRepository.class);
        ObjectProvider<DeviceRepository> deviceProvider = mock(ObjectProvider.class);
        when(deviceProvider.getIfAvailable()).thenReturn(deviceRepo);

        AuthServiceImpl linkingService = new AuthServiceImpl(
                userRepository, deviceProvider, restTemplate, true, "");

        UUID userId = UUID.randomUUID();
        when(userRepository.findByEmail("linked@gmail.com")).thenReturn(Optional.empty());
        when(userRepository.save(any(User.class))).thenAnswer(inv -> {
            User u = inv.getArgument(0);
            u.setId(userId);
            return u;
        });

        Device primaryDevice = Device.builder()
                .id(UUID.randomUUID())
                .installationId("install-1")
                .deviceKey("device-key-abcdef1234567890")
                .build();
        Device otherDevice = Device.builder()
                .id(UUID.randomUUID())
                .installationId("install-2")
                .anonymousUserId("anon-user-1234")
                .build();

        when(deviceRepo.findByDeviceKey("device-key-abcdef1234567890")).thenReturn(Optional.of(primaryDevice));
        when(deviceRepo.findByAnonymousUserId("anon-user-1234")).thenReturn(java.util.List.of(otherDevice));

        GoogleAuthRequest request = GoogleAuthRequest.builder()
                .email("linked@gmail.com")
                .name("Linked User")
                .deviceKey("device-key-abcdef1234567890")
                .anonymousUserId("anon-user-1234")
                .build();

        linkingService.authenticateWithGoogle(request, "install-1", null);

        assertThat(primaryDevice.getUserId()).isEqualTo(userId);
        assertThat(primaryDevice.getAnonymousUserId()).isEqualTo("anon-user-1234");
        assertThat(otherDevice.getUserId()).isEqualTo(userId);
    }

    @Test
    @DisplayName("user_sessions stores SHA-256 token hash, authenticates active session, rejects expired, and revokes on logout")
    @SuppressWarnings("unchecked")
    void shouldManageHashedUserSessionsAcrossAuthLookupAndLogout() {
        UserSessionRepository sessionRepo = mock(UserSessionRepository.class);
        ObjectProvider<UserSessionRepository> sessionProvider = mock(ObjectProvider.class);
        when(sessionProvider.getIfAvailable()).thenReturn(sessionRepo);

        AuthServiceImpl sessionService = new AuthServiceImpl(
                userRepository, null, sessionProvider, restTemplate, true, "");

        when(userRepository.findByEmail("alice@gmail.com")).thenReturn(Optional.of(existingUser));
        when(userRepository.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        when(userRepository.findById(existingUser.getId())).thenReturn(Optional.of(existingUser));

        java.util.concurrent.atomic.AtomicReference<UserSession> savedRef = new java.util.concurrent.atomic.AtomicReference<>();
        when(sessionRepo.save(any(UserSession.class))).thenAnswer(inv -> {
            UserSession s = inv.getArgument(0);
            savedRef.set(s);
            return s;
        });

        AuthResponse response = sessionService.authenticateWithGoogle(
                GoogleAuthRequest.builder().email("alice@gmail.com").name("Alice").build(),
                "inst-device-1",
                null
        );

        String rawToken = response.getToken();
        String expectedHash = SessionTokenHasher.sha256Hex(rawToken);
        UserSession storedSession = savedRef.get();
        assertThat(storedSession).isNotNull();
        assertThat(storedSession.getTokenHash()).isEqualTo(expectedHash).isNotEqualTo(rawToken);
        assertThat(storedSession.getInstallationId()).isEqualTo("inst-device-1");
        assertThat(storedSession.getExpiresAt()).isAfter(Instant.now());

        when(sessionRepo.findByTokenHashAndRevokedAtIsNullAndExpiresAtAfter(eq(expectedHash), any(Instant.class)))
                .thenReturn(Optional.of(storedSession));
        assertThat(sessionService.getCurrentUser("Bearer " + rawToken).getEmail()).isEqualTo("alice@gmail.com");

        // Expired/revoked session fails lookup and falls back to legacy token check (which misses)
        when(sessionRepo.findByTokenHashAndRevokedAtIsNullAndExpiresAtAfter(eq(expectedHash), any(Instant.class)))
                .thenReturn(Optional.empty());
        when(userRepository.findByAuthToken(rawToken)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> sessionService.getCurrentUser("Bearer " + rawToken))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("Invalid or expired session token");

        // Logout revokes the session hash
        when(sessionRepo.findByTokenHash(expectedHash)).thenReturn(Optional.of(storedSession));
        sessionService.logout("Bearer " + rawToken);
        assertThat(storedSession.getRevokedAt()).isNotNull();
    }
}
