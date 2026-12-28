package com.clarity.admin.security;

import com.clarity.admin.entity.AdminUser;
import com.clarity.admin.service.AdminAuthService;
import com.clarity.admin.service.AdminAuthServiceImpl;
import com.clarity.common.security.ApiProtectionInterceptor;
import com.clarity.exception.ApiException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.net.URI;
import java.util.Set;

@Slf4j
@Component
@RequiredArgsConstructor
public class AdminAuthInterceptor implements HandlerInterceptor {

    public static final String AUTHENTICATED_ADMIN_ATTR = "clarity.authenticatedAdmin";
    private static final Set<String> SAFE_METHODS = Set.of("GET", "HEAD", "OPTIONS", "TRACE");

    private final ObjectProvider<AdminAuthService> adminAuthServiceProvider;

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }

        ExtractedToken extracted = extractToken(request);
        if (extracted == null || extracted.token().isBlank()) {
            throw new ApiException("Authentication required", HttpStatus.UNAUTHORIZED);
        }

        if (extracted.fromCookie() && !SAFE_METHODS.contains(request.getMethod().toUpperCase())) {
            verifySameOrigin(request);
        }

        AdminAuthService adminAuthService = adminAuthServiceProvider.getIfAvailable();
        if (adminAuthService == null) {
            throw new ApiException("Authentication service unavailable", HttpStatus.SERVICE_UNAVAILABLE);
        }
        AdminUser admin = adminAuthService.authenticateSession(extracted.token());
        request.setAttribute(AUTHENTICATED_ADMIN_ATTR, admin);
        return true;
    }

    public static ExtractedToken extractToken(HttpServletRequest request) {
        String authHeader = request.getHeader("Authorization");
        if (authHeader != null && !authHeader.isBlank()) {
            String trimmed = authHeader.trim();
            if (!trimmed.startsWith("Bearer ")) {
                throw new ApiException("Invalid authorization header", HttpStatus.UNAUTHORIZED);
            }
            String token = trimmed.substring(7).trim();
            if (token.isEmpty()) {
                throw new ApiException("Invalid authorization header", HttpStatus.UNAUTHORIZED);
            }
            return new ExtractedToken(token, false);
        }

        Cookie[] cookies = request.getCookies();
        if (cookies != null) {
            for (Cookie cookie : cookies) {
                if (AdminAuthServiceImpl.SESSION_COOKIE_NAME.equals(cookie.getName())
                        && cookie.getValue() != null
                        && !cookie.getValue().isBlank()) {
                    return new ExtractedToken(cookie.getValue().trim(), true);
                }
            }
        }
        return null;
    }

    private void verifySameOrigin(HttpServletRequest request) {
        String origin = request.getHeader("Origin");
        if (origin == null || origin.isBlank()) {
            return;
        }
        String originAuthority;
        try {
            originAuthority = URI.create(origin.trim()).getAuthority();
        } catch (IllegalArgumentException e) {
            log.warn("Rejected admin request with malformed Origin header");
            throw new ApiException("Cross-origin request rejected", HttpStatus.FORBIDDEN);
        }
        if (originAuthority == null || originAuthority.isBlank()) {
            throw new ApiException("Cross-origin request rejected", HttpStatus.FORBIDDEN);
        }

        String host = request.getHeader("Host");
        if (host != null && originAuthority.equalsIgnoreCase(host.trim())) {
            return;
        }
        if (ApiProtectionInterceptor.isTrustedProxy(request.getRemoteAddr())) {
            String forwardedHost = request.getHeader("X-Forwarded-Host");
            if (forwardedHost != null && !forwardedHost.isBlank()) {
                String firstHost = forwardedHost.split(",")[0].trim();
                if (originAuthority.equalsIgnoreCase(firstHost)) {
                    return;
                }
            }
        }

        log.warn("Rejected cross-origin admin mutation: originAuthority={}, host={}", originAuthority, host);
        throw new ApiException("Cross-origin request rejected", HttpStatus.FORBIDDEN);
    }

    public record ExtractedToken(String token, boolean fromCookie) {
    }
}
