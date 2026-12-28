package com.clarity.admin.service;

import com.clarity.admin.dto.*;
import com.clarity.admin.entity.AdminSession;
import com.clarity.admin.entity.AdminUser;
import com.clarity.admin.repository.AdminSessionRepository;
import com.clarity.admin.repository.AdminUserRepository;
import com.clarity.admin.security.PasswordHasher;
import com.clarity.exception.ApiException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

@Slf4j
@Service
public class AdminAuthServiceImpl implements AdminAuthService {

    public static final String SESSION_COOKIE_NAME = "clarity_admin_session";
    public static final int MIN_PASSWORD_LENGTH = 10;
    public static final int MAX_PASSWORD_LENGTH = 128;

    private static final int MAX_FAILED_ATTEMPTS = 5;
    private static final Duration LOCKOUT_DURATION = Duration.ofMinutes(15);
    private static final Duration LAST_USED_UPDATE_INTERVAL = Duration.ofMinutes(1);
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final AdminUserRepository adminUserRepository;
    private final AdminSessionRepository adminSessionRepository;
    private final PasswordHasher passwordHasher;
    private final Duration sessionTtl;
    private volatile String dummyHash;

    public AdminAuthServiceImpl(
            AdminUserRepository adminUserRepository,
            AdminSessionRepository adminSessionRepository,
            PasswordHasher passwordHasher,
            @Value("${clarity.admin.session.ttl-hours:12}") long sessionTtlHours) {
        this.adminUserRepository = adminUserRepository;
        this.adminSessionRepository = adminSessionRepository;
        this.passwordHasher = passwordHasher;
        long safeHours = Math.max(1L, Math.min(168L, sessionTtlHours));
        this.sessionTtl = Duration.ofHours(safeHours);
    }

    @Override
    @Transactional(noRollbackFor = ApiException.class)
    public AdminAuthResponse login(AdminLoginRequest request) {
        String email = normalizeEmail(request.getEmail());
        String password = request.getPassword();
        Instant now = Instant.now();

        Optional<AdminUser> userOpt = adminUserRepository.findByEmail(email);
        if (userOpt.isEmpty()) {
            passwordHasher.verify(password, getDummyHash());
            log.warn("Admin login failed: unknown email");
            throw new ApiException("Invalid email or password", HttpStatus.UNAUTHORIZED);
        }

        AdminUser user = userOpt.get();
        if (!user.isActive()) {
            passwordHasher.verify(password, getDummyHash());
            log.warn("Admin login rejected for inactive account: id={}", user.getId());
            throw new ApiException("Invalid email or password", HttpStatus.UNAUTHORIZED);
        }

        if (user.getLockedUntil() != null && user.getLockedUntil().isAfter(now)) {
            log.warn("Admin login blocked due to temporary lockout: id={}", user.getId());
            throw new ApiException(
                    "Account is temporarily locked due to too many failed attempts. Please try again later.",
                    HttpStatus.TOO_MANY_REQUESTS
            );
        }

        if (!passwordHasher.verify(password, user.getPasswordHash())) {
            int nextAttempts = user.getFailedAttempts() + 1;
            if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
                user.setFailedAttempts(0);
                user.setLockedUntil(now.plus(LOCKOUT_DURATION));
                log.warn("Admin account locked for {} minutes after repeated failures: id={}",
                        LOCKOUT_DURATION.toMinutes(), user.getId());
            } else {
                user.setFailedAttempts(nextAttempts);
                log.warn("Admin login failed (attempt {}/{}): id={}",
                        nextAttempts, MAX_FAILED_ATTEMPTS, user.getId());
            }
            adminUserRepository.save(user);
            throw new ApiException("Invalid email or password", HttpStatus.UNAUTHORIZED);
        }

        user.setFailedAttempts(0);
        user.setLockedUntil(null);
        user.setLastLoginAt(now);
        adminUserRepository.save(user);

        adminSessionRepository.deleteByExpiresAtBefore(now);
        return issueSession(user, now);
    }

    @Override
    @Transactional
    public void logout(String rawToken) {
        if (rawToken == null || rawToken.isBlank()) {
            return;
        }
        adminSessionRepository.deleteByTokenHash(hashToken(rawToken.trim()));
    }

    @Override
    @Transactional(noRollbackFor = ApiException.class)
    public AdminUser authenticateSession(String rawToken) {
        if (rawToken == null || rawToken.isBlank()) {
            throw new ApiException("Authentication required", HttpStatus.UNAUTHORIZED);
        }
        Instant now = Instant.now();
        String tokenHash = hashToken(rawToken.trim());
        AdminSession session = adminSessionRepository.findByTokenHash(tokenHash)
                .orElseThrow(() -> new ApiException("Invalid or expired session", HttpStatus.UNAUTHORIZED));

        if (!session.getExpiresAt().isAfter(now)) {
            adminSessionRepository.delete(session);
            throw new ApiException("Session has expired. Please sign in again.", HttpStatus.UNAUTHORIZED);
        }

        AdminUser user = session.getAdminUser();
        if (user == null || !user.isActive()) {
            adminSessionRepository.delete(session);
            throw new ApiException("Invalid or expired session", HttpStatus.UNAUTHORIZED);
        }

        if (session.getLastUsedAt() == null
                || Duration.between(session.getLastUsedAt(), now).compareTo(LAST_USED_UPDATE_INTERVAL) >= 0) {
            session.setLastUsedAt(now);
            adminSessionRepository.save(session);
        }

        return user;
    }

    @Override
    public AdminUserDTO getAdminUserDTO(AdminUser user) {
        return AdminUserDTO.builder()
                .id(user.getId())
                .email(user.getEmail())
                .name(user.getName())
                .role(user.getRole())
                .active(user.isActive())
                .createdAt(user.getCreatedAt())
                .lastLoginAt(user.getLastLoginAt())
                .build();
    }

    @Override
    @Transactional
    public AdminAuthResponse changePassword(UUID adminUserId, ChangeAdminPasswordRequest request) {
        AdminUser user = adminUserRepository.findById(adminUserId)
                .filter(AdminUser::isActive)
                .orElseThrow(() -> new ApiException("Authentication required", HttpStatus.UNAUTHORIZED));

        if (!passwordHasher.verify(request.getCurrentPassword(), user.getPasswordHash())) {
            throw new ApiException("Current password is incorrect", HttpStatus.BAD_REQUEST);
        }
        if (request.getCurrentPassword().equals(request.getNewPassword())) {
            throw new ApiException("New password must be different from your current password", HttpStatus.BAD_REQUEST);
        }

        user.setPasswordHash(passwordHasher.hash(request.getNewPassword()));
        user.setFailedAttempts(0);
        user.setLockedUntil(null);
        adminUserRepository.save(user);

        adminSessionRepository.deleteByAdminUserId(user.getId());
        log.info("Admin password updated and existing sessions revoked: id={}", user.getId());

        return issueSession(user, Instant.now());
    }

    @Override
    @Transactional(readOnly = true)
    public List<AdminUserDTO> listAdminUsers() {
        return adminUserRepository.findAllByOrderByCreatedAtAsc()
                .stream()
                .map(this::getAdminUserDTO)
                .toList();
    }

    @Override
    @Transactional
    public AdminUserDTO createAdminUser(CreateAdminUserRequest request) {
        String email = normalizeEmail(request.getEmail());
        if (adminUserRepository.existsByEmail(email)) {
            throw new ApiException("An admin account already exists with email: " + email, HttpStatus.CONFLICT);
        }

        AdminUser user = AdminUser.builder()
                .email(email)
                .name(request.getName().trim())
                .passwordHash(passwordHasher.hash(request.getPassword()))
                .role("ADMIN")
                .active(true)
                .build();

        AdminUser saved = adminUserRepository.save(user);
        log.info("Admin user created: id={}, email={}", saved.getId(), saved.getEmail());
        return getAdminUserDTO(saved);
    }

    @Override
    @Transactional
    public void bootstrapInitialAdmin(String email, String password, String name) {
        long existingCount = adminUserRepository.count();
        if (existingCount > 0) {
            if (isNonBlank(email) && isNonBlank(password)) {
                log.info("Admin accounts already exist ({}); skipping ADMIN_EMAIL/ADMIN_PASSWORD bootstrap. You may unset ADMIN_PASSWORD.", existingCount);
            }
            return;
        }

        if (!isNonBlank(email) || !isNonBlank(password)) {
            log.warn("No admin accounts exist yet and ADMIN_EMAIL / ADMIN_PASSWORD are not configured. Set both environment variables and restart to bootstrap the first admin account.");
            return;
        }

        String normalizedEmail = normalizeEmail(email);
        if (!normalizedEmail.contains("@")) {
            log.error("Skipping admin bootstrap: ADMIN_EMAIL must be a valid email address");
            return;
        }
        if (password.length() < MIN_PASSWORD_LENGTH || password.length() > MAX_PASSWORD_LENGTH) {
            log.error("Skipping admin bootstrap: ADMIN_PASSWORD must be between {} and {} characters",
                    MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH);
            return;
        }

        String displayName = isNonBlank(name) ? name.trim() : "Clarity Admin";
        AdminUser admin = AdminUser.builder()
                .email(normalizedEmail)
                .name(displayName)
                .passwordHash(passwordHasher.hash(password))
                .role("ADMIN")
                .active(true)
                .build();
        adminUserRepository.save(admin);
        log.info("Bootstrapped initial admin account for email={}", normalizedEmail);
    }

    @Override
    public Duration getSessionTtl() {
        return sessionTtl;
    }

    private AdminAuthResponse issueSession(AdminUser user, Instant now) {
        String rawToken = generateSessionToken();
        Instant expiresAt = now.plus(sessionTtl);
        AdminSession session = AdminSession.builder()
                .adminUser(user)
                .tokenHash(hashToken(rawToken))
                .expiresAt(expiresAt)
                .lastUsedAt(now)
                .build();
        adminSessionRepository.save(session);

        return AdminAuthResponse.builder()
                .token(rawToken)
                .expiresAt(expiresAt)
                .admin(getAdminUserDTO(user))
                .build();
    }

    private String getDummyHash() {
        String cached = dummyHash;
        if (cached == null) {
            synchronized (this) {
                cached = dummyHash;
                if (cached == null) {
                    cached = passwordHasher.hash("dummy-timing-equalizer-password");
                    dummyHash = cached;
                }
            }
        }
        return cached;
    }

    public static String hashToken(String rawToken) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(rawToken.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static String generateSessionToken() {
        byte[] bytes = new byte[32];
        SECURE_RANDOM.nextBytes(bytes);
        return "clra_" + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String normalizeEmail(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }

    private static boolean isNonBlank(String value) {
        return value != null && !value.trim().isEmpty();
    }
}
