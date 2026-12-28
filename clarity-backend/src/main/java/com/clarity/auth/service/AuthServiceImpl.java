package com.clarity.auth.service;

import com.clarity.auth.dto.AuthResponse;
import com.clarity.auth.dto.GoogleAuthRequest;
import com.clarity.auth.dto.UserDTO;
import com.clarity.auth.entity.User;
import com.clarity.auth.entity.UserSession;
import com.clarity.auth.repository.UserRepository;
import com.clarity.auth.repository.UserSessionRepository;
import com.clarity.device.entity.Device;
import com.clarity.device.repository.DeviceRepository;
import com.clarity.exception.ApiException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.client.RestTemplate;

import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.http.client.JdkClientHttpRequestFactory;

@Slf4j
@Service
public class AuthServiceImpl implements AuthService {

    private final UserRepository userRepository;
    private final ObjectProvider<DeviceRepository> deviceRepositoryProvider;
    private final ObjectProvider<UserSessionRepository> userSessionRepositoryProvider;
    private final RestTemplate restTemplate;
    private final boolean allowUnverifiedFallback;
    private final Set<String> allowedGoogleClientIds;

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final long SESSION_TTL_DAYS = 90L;

    @Autowired
    public AuthServiceImpl(
            UserRepository userRepository,
            ObjectProvider<DeviceRepository> deviceRepositoryProvider,
            ObjectProvider<UserSessionRepository> userSessionRepositoryProvider,
            @Value("${clarity.auth.allow-unverified-fallback:false}") boolean allowUnverifiedFallback,
            @Value("${clarity.auth.google-client-id:}") String googleClientIds) {
        this(
                userRepository,
                deviceRepositoryProvider,
                userSessionRepositoryProvider,
                createTimeoutRestTemplate(),
                allowUnverifiedFallback,
                googleClientIds
        );
    }

    private static RestTemplate createTimeoutRestTemplate() {
        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(httpClient);
        factory.setReadTimeout(Duration.ofSeconds(10));
        return new RestTemplate(factory);
    }

    private static String generateSessionToken() {
        byte[] bytes = new byte[32];
        SECURE_RANDOM.nextBytes(bytes);
        return "clr_" + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public AuthServiceImpl(
            UserRepository userRepository,
            RestTemplate restTemplate,
            boolean allowUnverifiedFallback,
            String googleClientIds) {
        this(userRepository, null, null, restTemplate, allowUnverifiedFallback, googleClientIds);
    }

    public AuthServiceImpl(
            UserRepository userRepository,
            ObjectProvider<DeviceRepository> deviceRepositoryProvider,
            RestTemplate restTemplate,
            boolean allowUnverifiedFallback,
            String googleClientIds) {
        this(userRepository, deviceRepositoryProvider, null, restTemplate, allowUnverifiedFallback, googleClientIds);
    }

    public AuthServiceImpl(
            UserRepository userRepository,
            ObjectProvider<DeviceRepository> deviceRepositoryProvider,
            ObjectProvider<UserSessionRepository> userSessionRepositoryProvider,
            RestTemplate restTemplate,
            boolean allowUnverifiedFallback,
            String googleClientIds) {
        this.userRepository = userRepository;
        this.deviceRepositoryProvider = deviceRepositoryProvider;
        this.userSessionRepositoryProvider = userSessionRepositoryProvider;
        this.restTemplate = restTemplate;
        this.allowUnverifiedFallback = allowUnverifiedFallback;
        this.allowedGoogleClientIds = googleClientIds == null
                ? Set.of()
                : Arrays.stream(googleClientIds.split(","))
                        .map(String::trim)
                        .filter(s -> !s.isEmpty())
                        .collect(Collectors.toSet());
    }

    @Override
    @Transactional
    public AuthResponse authenticateWithGoogle(GoogleAuthRequest request) {
        return authenticateWithGoogle(request, null, null);
    }

    @Override
    @Transactional
    public AuthResponse authenticateWithGoogle(GoogleAuthRequest request, String installationId, String headerDeviceKey) {
        String email = null;
        String name = null;
        String avatarUrl = null;
        String googleId = null;

        // 1. Verify Google ID token via Google TokenInfo API
        if (request.getIdToken() != null && !request.getIdToken().trim().isEmpty()) {
            try {
                String encodedToken = URLEncoder.encode(request.getIdToken().trim(), StandardCharsets.UTF_8);
                String tokenInfoUrl = "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodedToken;
                @SuppressWarnings("unchecked")
                Map<String, Object> tokenInfo = restTemplate.getForObject(tokenInfoUrl, Map.class);
                if (tokenInfo != null && tokenInfo.containsKey("email")) {
                    Object emailVerified = tokenInfo.get("email_verified");
                    if (!"true".equalsIgnoreCase(String.valueOf(emailVerified))) {
                        throw new ApiException("Google account email is not verified", HttpStatus.UNAUTHORIZED);
                    }
                    if (allowedGoogleClientIds.isEmpty()) {
                        if (!allowUnverifiedFallback) {
                            throw new ApiException("Google OAuth client ID is not configured", HttpStatus.SERVICE_UNAVAILABLE);
                        }
                    } else {
                        String aud = tokenInfo.get("aud") != null ? String.valueOf(tokenInfo.get("aud")).trim() : "";
                        String azp = tokenInfo.get("azp") != null ? String.valueOf(tokenInfo.get("azp")).trim() : "";
                        if (!allowedGoogleClientIds.contains(aud) && !allowedGoogleClientIds.contains(azp)) {
                            throw new ApiException("Google token audience mismatch", HttpStatus.UNAUTHORIZED);
                        }
                    }
                    email = (String) tokenInfo.get("email");
                    name = (String) tokenInfo.get("name");
                    avatarUrl = (String) tokenInfo.get("picture");
                    googleId = (String) tokenInfo.get("sub");
                }
            } catch (ApiException e) {
                throw e;
            } catch (Exception e) {
                log.warn("Google tokeninfo verification failed: {}", e.getMessage());
            }
        }

        // Only allow unverified profile fallback in explicitly configured local/dev environments
        if (email == null && allowUnverifiedFallback && request.getEmail() != null && !request.getEmail().trim().isEmpty()) {
            email = request.getEmail().trim().toLowerCase();
            name = request.getName();
            avatarUrl = request.getAvatarUrl();
        }

        if (email == null || email.trim().isEmpty()) {
            throw new ApiException("Invalid or unverified Google authentication token", HttpStatus.UNAUTHORIZED);
        }

        email = email.trim().toLowerCase();
        if (name == null || name.trim().isEmpty()) {
            name = email.split("@")[0];
        }

        // 2. Find or create user
        Optional<User> existingUser = userRepository.findByEmail(email);
        User user;
        Instant now = Instant.now();
        String sessionToken = generateSessionToken();

        UserSessionRepository sessionRepo = userSessionRepositoryProvider != null
                ? userSessionRepositoryProvider.getIfAvailable()
                : null;

        if (existingUser.isPresent()) {
            user = existingUser.get();
            user.setName(name);
            if (avatarUrl != null) {
                user.setAvatarUrl(avatarUrl);
            }
            if (googleId != null) {
                user.setGoogleId(googleId);
            }
            if (sessionRepo == null) {
                user.setAuthToken(sessionToken);
            }
            user.setLastLoginAt(now);
        } else {
            user = User.builder()
                    .email(email)
                    .name(name)
                    .avatarUrl(avatarUrl)
                    .googleId(googleId)
                    .authToken(sessionRepo == null ? sessionToken : null)
                    .status("ACTIVE")
                    .lastLoginAt(now)
                    .build();
        }

        user = userRepository.save(user);
        if (sessionRepo != null) {
            UserSession session = UserSession.builder()
                    .userId(user.getId())
                    .tokenHash(SessionTokenHasher.sha256Hex(sessionToken))
                    .installationId(trimToNull(installationId))
                    .expiresAt(now.plus(SESSION_TTL_DAYS, ChronoUnit.DAYS))
                    .build();
            sessionRepo.save(session);
        }
        linkDeviceToUser(user.getId(), installationId, headerDeviceKey, request);

        log.info("User authenticated via Google: id={}", user.getId());

        return AuthResponse.builder()
                .token(sessionToken)
                .user(mapToDTO(user))
                .build();
    }

    @Override
    @Transactional(readOnly = true)
    public UserDTO getCurrentUser(String authHeader) {
        String token = extractToken(authHeader);
        UserSessionRepository sessionRepo = userSessionRepositoryProvider != null
                ? userSessionRepositoryProvider.getIfAvailable()
                : null;
        if (sessionRepo != null) {
            String tokenHash = SessionTokenHasher.sha256Hex(token);
            Optional<UserSession> sessionOpt =
                    sessionRepo.findByTokenHashAndRevokedAtIsNullAndExpiresAtAfter(tokenHash, Instant.now());
            if (sessionOpt.isPresent()) {
                User user = userRepository.findById(sessionOpt.get().getUserId())
                        .orElseThrow(() -> new ApiException("Invalid or expired session token", HttpStatus.UNAUTHORIZED));
                return mapToDTO(user);
            }
        }
        User user = userRepository.findByAuthToken(token)
                .orElseThrow(() -> new ApiException("Invalid or expired session token", HttpStatus.UNAUTHORIZED));
        return mapToDTO(user);
    }

    @Override
    @Transactional
    public void logout(String authHeader) {
        try {
            String token = extractToken(authHeader);
            UserSessionRepository sessionRepo = userSessionRepositoryProvider != null
                    ? userSessionRepositoryProvider.getIfAvailable()
                    : null;
            if (sessionRepo != null) {
                String tokenHash = SessionTokenHasher.sha256Hex(token);
                sessionRepo.findByTokenHash(tokenHash).ifPresent(session -> {
                    if (session.getRevokedAt() == null) {
                        session.setRevokedAt(Instant.now());
                        sessionRepo.save(session);
                    }
                });
            }
            userRepository.findByAuthToken(token).ifPresent(user -> {
                user.setAuthToken(null);
                userRepository.save(user);
            });
        } catch (Exception e) {
            log.debug("Logout called with invalid or empty token: {}", e.getMessage());
        }
    }

    private void linkDeviceToUser(UUID userId, String installationId, String headerDeviceKey, GoogleAuthRequest request) {
        if (deviceRepositoryProvider == null) {
            return;
        }
        DeviceRepository deviceRepository = deviceRepositoryProvider.getIfAvailable();
        if (deviceRepository == null) {
            return;
        }

        String effectiveDeviceKey = trimToNull(request.getDeviceKey());
        if (effectiveDeviceKey == null) {
            effectiveDeviceKey = trimToNull(headerDeviceKey);
        }
        String effectiveInstallId = trimToNull(installationId);
        String effectiveAnonId = trimToNull(request.getAnonymousUserId());

        Optional<Device> deviceOpt = effectiveDeviceKey != null
                ? deviceRepository.findByDeviceKey(effectiveDeviceKey)
                : Optional.empty();
        if (deviceOpt.isEmpty() && effectiveInstallId != null) {
            deviceOpt = deviceRepository.findByInstallationId(effectiveInstallId);
        }

        deviceOpt.ifPresent(device -> {
            if (device.getUserId() == null || device.getUserId().equals(userId)) {
                device.setUserId(userId);
                if (effectiveAnonId != null && device.getAnonymousUserId() == null) {
                    device.setAnonymousUserId(effectiveAnonId);
                }
                deviceRepository.save(device);
            } else {
                log.warn("Skipped relinking device {} already bound to a different user", device.getId());
            }
        });

        if (effectiveAnonId != null) {
            for (Device related : deviceRepository.findByAnonymousUserId(effectiveAnonId)) {
                if (related.getUserId() == null) {
                    related.setUserId(userId);
                    deviceRepository.save(related);
                }
            }
        }
    }

    private static String trimToNull(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private String extractToken(String authHeader) {
        if (authHeader == null || authHeader.trim().isEmpty()) {
            throw new ApiException("Authorization token is required", HttpStatus.UNAUTHORIZED);
        }
        String trimmed = authHeader.trim();
        if (trimmed.startsWith("Bearer ")) {
            return trimmed.substring(7).trim();
        }
        return trimmed;
    }

    private UserDTO mapToDTO(User user) {
        return UserDTO.builder()
                .id(user.getId())
                .email(user.getEmail())
                .name(user.getName())
                .avatarUrl(user.getAvatarUrl())
                .createdAt(user.getCreatedAt())
                .build();
    }
}
