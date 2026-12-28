package com.clarity.admin;

import com.clarity.admin.entity.AdminUser;
import com.clarity.admin.security.AdminAuthInterceptor;
import com.clarity.admin.service.AdminAuthService;
import com.clarity.admin.service.AdminAuthServiceImpl;
import com.clarity.exception.ApiException;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AdminAuthInterceptorTest {

    private AdminAuthService adminAuthService;
    private AdminAuthInterceptor interceptor;
    private AdminUser admin;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        adminAuthService = mock(AdminAuthService.class);
        ObjectProvider<AdminAuthService> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(adminAuthService);
        interceptor = new AdminAuthInterceptor(provider);
        admin = AdminUser.builder()
                .id(UUID.randomUUID())
                .email("admin@clarity.local")
                .name("Clarity Admin")
                .role("ADMIN")
                .active(true)
                .build();
    }

    @Test
    @DisplayName("rejects request missing both Bearer header and session cookie")
    void shouldRejectUnauthenticatedRequest() {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/admin/stats");
        assertThatThrownBy(() -> interceptor.preHandle(req, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("rejects malformed Authorization header instead of falling back to cookie")
    void shouldRejectMalformedAuthHeader() {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/admin/stats");
        req.addHeader("Authorization", "Basic abc");
        req.setCookies(new Cookie(AdminAuthServiceImpl.SESSION_COOKIE_NAME, "valid-cookie"));

        assertThatThrownBy(() -> interceptor.preHandle(req, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("rejects cross-origin mutation authenticated via cookie")
    void shouldRejectCrossOriginCookieMutation() {
        MockHttpServletRequest req = new MockHttpServletRequest("PUT", "/api/v1/admin/config");
        req.setRemoteAddr("198.51.100.10");
        req.addHeader("Host", "clarity-lqdi.onrender.com");
        req.addHeader("Origin", "https://evil.example");
        req.setCookies(new Cookie(AdminAuthServiceImpl.SESSION_COOKIE_NAME, "valid-cookie"));

        assertThatThrownBy(() -> interceptor.preHandle(req, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    @DisplayName("ignores spoofed X-Forwarded-Host from untrusted public IP")
    void shouldIgnoreSpoofedForwardedHost() {
        MockHttpServletRequest req = new MockHttpServletRequest("PUT", "/api/v1/admin/config");
        req.setRemoteAddr("203.0.113.5");
        req.addHeader("Host", "clarity-lqdi.onrender.com");
        req.addHeader("X-Forwarded-Host", "evil.example");
        req.addHeader("Origin", "https://evil.example");
        req.setCookies(new Cookie(AdminAuthServiceImpl.SESSION_COOKIE_NAME, "valid-cookie"));

        assertThatThrownBy(() -> interceptor.preHandle(req, new MockHttpServletResponse(), new Object()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    @DisplayName("allows same-origin mutation authenticated via cookie and attaches admin user")
    void shouldAllowSameOriginCookieMutation() {
        when(adminAuthService.authenticateSession("valid-cookie")).thenReturn(admin);

        MockHttpServletRequest req = new MockHttpServletRequest("PUT", "/api/v1/admin/config");
        req.addHeader("Host", "localhost:8080");
        req.addHeader("Origin", "http://localhost:8080");
        req.setCookies(new Cookie(AdminAuthServiceImpl.SESSION_COOKIE_NAME, "valid-cookie"));

        boolean allowed = interceptor.preHandle(req, new MockHttpServletResponse(), new Object());
        assertThat(allowed).isTrue();
        assertThat(req.getAttribute(AdminAuthInterceptor.AUTHENTICATED_ADMIN_ATTR)).isSameAs(admin);
    }
}
