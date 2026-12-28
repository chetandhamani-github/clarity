package com.clarity.common.security;

import com.clarity.auth.repository.UserRepository;
import com.clarity.auth.repository.UserSessionRepository;
import com.clarity.auth.service.SessionTokenHasher;
import com.clarity.device.entity.Device;
import com.clarity.device.entity.DeviceStatus;
import com.clarity.device.repository.DeviceRepository;
import com.clarity.exception.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

@Component
public class ApiProtectionInterceptor implements HandlerInterceptor {

    private static final long WINDOW_MS = 60_000L;
    private static final int AI_LIMIT_PER_MIN = 30;
    private static final int AI_IP_LIMIT_PER_MIN = 45;
    private static final int AUTH_LIMIT_PER_MIN = 20;
    private static final int SPLITWISE_LIMIT_PER_MIN = 60;
    private static final int ADMIN_LIMIT_PER_MIN = 30;
    private static final int ADMIN_LOGIN_LIMIT_PER_MIN = 10;
    private static final int DEVICE_LIMIT_PER_MIN = 30;
    private static final int DEVICE_IP_LIMIT_PER_MIN = 120;
    private static final int MAX_BUCKET_ENTRIES = 10_000;
    private static final Pattern INSTALLATION_ID_PATTERN = Pattern.compile("^[A-Za-z0-9._-]{8,128}$");
    private static final Pattern DEVICE_KEY_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]{16,128}$");

    private final ObjectProvider<DeviceRepository> deviceRepositoryProvider;
    private final ObjectProvider<UserRepository> userRepositoryProvider;
    private ObjectProvider<UserSessionRepository> userSessionRepositoryProvider;
    private final boolean requireClientIdentity;
    private final Map<String, RateBucket> buckets = new ConcurrentHashMap<>();

    @org.springframework.beans.factory.annotation.Autowired
    public void setUserSessionRepositoryProvider(ObjectProvider<UserSessionRepository> provider) {
        this.userSessionRepositoryProvider = provider;
    }

    public ApiProtectionInterceptor(
            ObjectProvider<DeviceRepository> deviceRepositoryProvider,
            ObjectProvider<UserRepository> userRepositoryProvider,
            @Value("${clarity.security.require-client-identity:true}") boolean requireClientIdentity) {
        this.deviceRepositoryProvider = deviceRepositoryProvider;
        this.userRepositoryProvider = userRepositoryProvider;
        this.requireClientIdentity = requireClientIdentity;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }

        String path = request.getRequestURI();
        String installationId = trimToNull(request.getHeader("X-Installation-Id"));
        String deviceKey = trimToNull(request.getHeader("X-Device-Key"));
        String authHeader = trimToNull(request.getHeader("Authorization"));

        if (requireClientIdentity && (path.startsWith("/api/v1/ai") || path.startsWith("/api/v1/splitwise"))) {
            if (authHeader != null && !hasValidBearerToken(authHeader)) {
                throw new ApiException("Invalid or expired authentication token", HttpStatus.UNAUTHORIZED);
            }

            boolean hasValidInstall = isValidInstallationId(installationId);
            boolean hasValidDeviceKey = isValidDeviceKey(deviceKey);
            boolean hasValidAuth = authHeader != null;

            if (!hasValidInstall && !hasValidAuth) {
                throw new ApiException("Missing or invalid client credentials", HttpStatus.UNAUTHORIZED);
            }

            DeviceRepository deviceRepository = deviceRepositoryProvider.getIfAvailable();
            if (deviceRepository != null) {
                if (hasValidInstall) {
                    Optional<Device> deviceOpt = deviceRepository.findByInstallationId(installationId);
                    if (deviceOpt.isPresent()
                            && (deviceOpt.get().getStatus() == DeviceStatus.BLOCKED
                            || deviceOpt.get().getStatus() == DeviceStatus.SUSPENDED)) {
                        throw new ApiException("Device access has been suspended", HttpStatus.FORBIDDEN);
                    }
                }
                if (hasValidDeviceKey) {
                    Optional<Device> deviceByKeyOpt = deviceRepository.findByDeviceKey(deviceKey);
                    if (deviceByKeyOpt.isPresent()
                            && (deviceByKeyOpt.get().getStatus() == DeviceStatus.BLOCKED
                            || deviceByKeyOpt.get().getStatus() == DeviceStatus.SUSPENDED)) {
                        throw new ApiException("Device access has been suspended", HttpStatus.FORBIDDEN);
                    }
                }
            }
        }

        String group;
        int limit;
        if (path.startsWith("/api/v1/ai")) {
            group = "ai";
            limit = AI_LIMIT_PER_MIN;
        } else if (path.startsWith("/api/v1/auth")) {
            group = "auth";
            limit = AUTH_LIMIT_PER_MIN;
        } else if (path.startsWith("/api/v1/splitwise")) {
            group = "splitwise";
            limit = SPLITWISE_LIMIT_PER_MIN;
        } else if (path.startsWith("/api/v1/admin/auth/login")) {
            group = "admin_login";
            limit = ADMIN_LOGIN_LIMIT_PER_MIN;
        } else if (path.startsWith("/api/v1/admin")) {
            group = "admin";
            limit = ADMIN_LIMIT_PER_MIN;
        } else if (path.startsWith("/api/v1/devices")) {
            group = "devices";
            limit = DEVICE_LIMIT_PER_MIN;
        } else {
            return true;
        }

        String effectiveInstallId = installationId != null
                ? installationId
                : ("devices".equals(group) ? extractDeviceStatusInstallId(path) : null);

        String clientKey;
        if ("admin".equals(group) || "admin_login".equals(group)) {
            clientKey = "ip:" + resolveClientIp(request);
        } else if (("ai".equals(group) || "splitwise".equals(group)) && authHeader != null) {
            clientKey = "auth:" + sha256Prefix(authHeader);
        } else if (isValidDeviceKey(deviceKey)) {
            clientKey = "dev:" + deviceKey;
        } else if (effectiveInstallId != null) {
            clientKey = "inst:" + effectiveInstallId;
        } else if (authHeader != null) {
            clientKey = "auth:" + sha256Prefix(authHeader);
        } else {
            clientKey = "ip:" + resolveClientIp(request);
        }

        if (!allowRequest(group + ":" + clientKey, limit)) {
            response.setHeader("Retry-After", "60");
            throw new ApiException("Too many requests. Please wait a moment and try again.", HttpStatus.TOO_MANY_REQUESTS);
        }

        if ("ai".equals(group) && !clientKey.startsWith("ip:")) {
            String ipKey = "ai:ip:" + resolveClientIp(request);
            if (!allowRequest(ipKey, AI_IP_LIMIT_PER_MIN)) {
                response.setHeader("Retry-After", "60");
                throw new ApiException("Too many AI requests from this network. Please wait a moment.", HttpStatus.TOO_MANY_REQUESTS);
            }
        } else if ("devices".equals(group) && !clientKey.startsWith("ip:")) {
            String ipKey = "devices:ip:" + resolveClientIp(request);
            if (!allowRequest(ipKey, DEVICE_IP_LIMIT_PER_MIN)) {
                response.setHeader("Retry-After", "60");
                throw new ApiException("Too many device requests from this network. Please wait a moment.", HttpStatus.TOO_MANY_REQUESTS);
            }
        }

        return true;
    }

    private boolean hasValidBearerToken(String authHeader) {
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            return false;
        }
        String token = authHeader.substring(7).trim();
        if (token.isEmpty()) {
            return false;
        }
        UserSessionRepository sessionRepo = userSessionRepositoryProvider != null
                ? userSessionRepositoryProvider.getIfAvailable()
                : null;
        if (sessionRepo != null) {
            String tokenHash = SessionTokenHasher.sha256Hex(token);
            if (sessionRepo.findByTokenHashAndRevokedAtIsNullAndExpiresAtAfter(tokenHash, Instant.now()).isPresent()) {
                return true;
            }
        }
        UserRepository userRepository = userRepositoryProvider.getIfAvailable();
        if (userRepository == null) {
            return false;
        }
        return userRepository.findByAuthToken(token).isPresent();
    }

    private boolean allowRequest(String key, int limit) {
        long now = System.currentTimeMillis();
        if (buckets.size() >= MAX_BUCKET_ENTRIES) {
            buckets.entrySet().removeIf(entry -> now - entry.getValue().windowStart >= WINDOW_MS);
            if (buckets.size() >= MAX_BUCKET_ENTRIES && !buckets.containsKey(key)) {
                return false;
            }
        }

        RateBucket bucket = buckets.compute(key, (k, existing) -> {
            if (existing == null || now - existing.windowStart >= WINDOW_MS) {
                return new RateBucket(now);
            }
            return existing;
        });
        return bucket.count.incrementAndGet() <= limit;
    }

    private static String sha256Prefix(String value) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest, 0, 8);
        } catch (Exception e) {
            return Integer.toHexString(value.hashCode());
        }
    }

    private static String resolveClientIp(HttpServletRequest request) {
        String remoteAddr = request.getRemoteAddr();
        if (isTrustedProxy(remoteAddr)) {
            String forwarded = trimToNull(request.getHeader("X-Forwarded-For"));
            if (forwarded != null) {
                String[] parts = forwarded.split(",");
                for (int i = parts.length - 1; i >= 0; i--) {
                    String candidate = parts[i].trim();
                    if (!candidate.isEmpty() && !isTrustedProxy(candidate)) {
                        return candidate;
                    }
                }
                return parts[parts.length - 1].trim();
            }
        }
        return remoteAddr != null ? remoteAddr : "unknown";
    }

    public static boolean isTrustedProxy(String remoteAddr) {
        if (remoteAddr == null || remoteAddr.isBlank()) {
            return false;
        }
        if ("127.0.0.1".equals(remoteAddr) || "::1".equals(remoteAddr) || "0:0:0:0:0:0:0:1".equals(remoteAddr)) {
            return true;
        }
        if (remoteAddr.startsWith("10.") || remoteAddr.startsWith("192.168.")) {
            return true;
        }
        if (remoteAddr.startsWith("172.")) {
            String[] parts = remoteAddr.split("\\.");
            if (parts.length >= 2) {
                try {
                    int second = Integer.parseInt(parts[1]);
                    return second >= 16 && second <= 31;
                } catch (NumberFormatException ignored) {
                    return false;
                }
            }
        }
        return false;
    }

    private static String extractDeviceStatusInstallId(String path) {
        String prefix = "/api/v1/devices/";
        String suffix = "/status";
        if (!path.startsWith(prefix) || !path.endsWith(suffix)) {
            return null;
        }
        String id = path.substring(prefix.length(), path.length() - suffix.length());
        return isValidInstallationId(id) ? id : null;
    }

    private static boolean isValidInstallationId(String installationId) {
        return installationId != null && INSTALLATION_ID_PATTERN.matcher(installationId).matches();
    }

    private static boolean isValidDeviceKey(String deviceKey) {
        return deviceKey != null && DEVICE_KEY_PATTERN.matcher(deviceKey).matches();
    }

    private static String trimToNull(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static final class RateBucket {
        final long windowStart;
        final AtomicInteger count = new AtomicInteger(0);

        RateBucket(long windowStart) {
            this.windowStart = windowStart;
        }
    }
}

