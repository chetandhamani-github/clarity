package com.clarity.admin;

import com.clarity.admin.dto.AdminAuthResponse;
import com.clarity.admin.dto.AdminLoginRequest;
import com.clarity.admin.dto.ChangeAdminPasswordRequest;
import com.clarity.admin.dto.CreateAdminUserRequest;
import com.clarity.admin.entity.AdminSession;
import com.clarity.admin.entity.AdminUser;
import com.clarity.admin.repository.AdminSessionRepository;
import com.clarity.admin.repository.AdminUserRepository;
import com.clarity.admin.security.PasswordHasher;
import com.clarity.admin.service.AdminAuthServiceImpl;
import com.clarity.exception.ApiException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class AdminAuthServiceImplTest {

    @Mock
    private AdminUserRepository adminUserRepository;

    @Mock
    private AdminSessionRepository adminSessionRepository;

    @Mock
    private PasswordHasher passwordHasher;

    private AdminAuthServiceImpl service;
    private AdminUser adminUser;

    @BeforeEach
    void setUp() {
        service = new AdminAuthServiceImpl(adminUserRepository, adminSessionRepository, passwordHasher, 12);
        adminUser = AdminUser.builder()
                .id(UUID.randomUUID())
                .email("admin@clarity.local")
                .name("Clarity Admin")
                .passwordHash("hashed-password")
                .role("ADMIN")
                .active(true)
                .failedAttempts(0)
                .build();
    }

    @Test
    @DisplayName("login succeeds, resets failure count, and stores SHA-256 hashed session token")
    void shouldLoginAndStoreHashedToken() {
        adminUser.setFailedAttempts(2);
        when(adminUserRepository.findByEmail("admin@clarity.local")).thenReturn(Optional.of(adminUser));
        when(passwordHasher.verify("CorrectPass123!", "hashed-password")).thenReturn(true);

        AdminAuthResponse response = service.login(new AdminLoginRequest("  Admin@Clarity.Local ", "CorrectPass123!"));

        assertThat(response.getToken()).startsWith("clra_");
        assertThat(response.getAdmin().getEmail()).isEqualTo("admin@clarity.local");
        assertThat(adminUser.getFailedAttempts()).isZero();
        assertThat(adminUser.getLockedUntil()).isNull();
        assertThat(adminUser.getLastLoginAt()).isNotNull();

        ArgumentCaptor<AdminSession> sessionCaptor = ArgumentCaptor.forClass(AdminSession.class);
        verify(adminSessionRepository).save(sessionCaptor.capture());
        AdminSession savedSession = sessionCaptor.getValue();
        assertThat(savedSession.getTokenHash()).isEqualTo(AdminAuthServiceImpl.hashToken(response.getToken()));
        assertThat(savedSession.getTokenHash()).isNotEqualTo(response.getToken());
    }

    @Test
    @DisplayName("login locks account after 5 consecutive failed attempts")
    void shouldLockAccountAfterFiveFailures() {
        adminUser.setFailedAttempts(4);
        when(adminUserRepository.findByEmail("admin@clarity.local")).thenReturn(Optional.of(adminUser));
        when(passwordHasher.verify("wrong", "hashed-password")).thenReturn(false);

        assertThatThrownBy(() -> service.login(new AdminLoginRequest("admin@clarity.local", "wrong")))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.UNAUTHORIZED);

        assertThat(adminUser.getFailedAttempts()).isZero();
        assertThat(adminUser.getLockedUntil()).isAfter(Instant.now().plus(Duration.ofMinutes(14)));
        verify(adminUserRepository).save(adminUser);
    }

    @Test
    @DisplayName("login rejects locked account with 429")
    void shouldRejectLockedAccount() {
        adminUser.setLockedUntil(Instant.now().plus(Duration.ofMinutes(10)));
        when(adminUserRepository.findByEmail("admin@clarity.local")).thenReturn(Optional.of(adminUser));

        assertThatThrownBy(() -> service.login(new AdminLoginRequest("admin@clarity.local", "CorrectPass123!")))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);

        verifyNoInteractions(passwordHasher);
    }

    @Test
    @DisplayName("authenticateSession deletes and rejects expired session")
    void shouldRejectExpiredSession() {
        AdminSession expired = AdminSession.builder()
                .id(UUID.randomUUID())
                .adminUser(adminUser)
                .tokenHash(AdminAuthServiceImpl.hashToken("expired-token"))
                .expiresAt(Instant.now().minusSeconds(10))
                .lastUsedAt(Instant.now().minusSeconds(120))
                .build();
        when(adminSessionRepository.findByTokenHash(expired.getTokenHash())).thenReturn(Optional.of(expired));

        assertThatThrownBy(() -> service.authenticateSession("expired-token"))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.UNAUTHORIZED);

        verify(adminSessionRepository).delete(expired);
    }

    @Test
    @DisplayName("changePassword validates current password, revokes old sessions, and returns new session")
    void shouldRotateSessionOnChangePassword() {
        when(adminUserRepository.findById(adminUser.getId())).thenReturn(Optional.of(adminUser));
        when(passwordHasher.verify("OldPassword123!", "hashed-password")).thenReturn(true);
        when(passwordHasher.hash("NewPassword456!")).thenReturn("new-hashed-password");

        AdminAuthResponse response = service.changePassword(
                adminUser.getId(),
                new ChangeAdminPasswordRequest("OldPassword123!", "NewPassword456!")
        );

        assertThat(adminUser.getPasswordHash()).isEqualTo("new-hashed-password");
        assertThat(response.getToken()).startsWith("clra_");
        verify(adminSessionRepository).deleteByAdminUserId(adminUser.getId());
        verify(adminSessionRepository).save(any(AdminSession.class));
    }

    @Test
    @DisplayName("createAdminUser rejects duplicate email with 409 Conflict")
    void shouldRejectDuplicateAdminEmail() {
        when(adminUserRepository.existsByEmail("admin@clarity.local")).thenReturn(true);

        assertThatThrownBy(() -> service.createAdminUser(
                new CreateAdminUserRequest("ADMIN@clarity.local", "Second Admin", "StrongPass123!")))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.CONFLICT);
    }

    @Test
    @DisplayName("bootstrapInitialAdmin creates first admin only when table is empty")
    void shouldBootstrapOnlyWhenEmpty() {
        when(adminUserRepository.count()).thenReturn(0L);
        when(passwordHasher.hash("BootstrapPass123!")).thenReturn("bootstrap-hash");

        service.bootstrapInitialAdmin("owner@clarity.app", "BootstrapPass123!", "Owner");
        verify(adminUserRepository).save(any(AdminUser.class));

        clearInvocations(adminUserRepository);
        when(adminUserRepository.count()).thenReturn(1L);
        service.bootstrapInitialAdmin("other@clarity.app", "BootstrapPass123!", "Other");
        verify(adminUserRepository, never()).save(any(AdminUser.class));
    }
}
