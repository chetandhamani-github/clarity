package com.clarity.admin;

import com.clarity.admin.controller.AdminAuthController;
import com.clarity.admin.dto.AdminAuthResponse;
import com.clarity.admin.dto.AdminLoginRequest;
import com.clarity.admin.dto.AdminUserDTO;
import com.clarity.admin.entity.AdminUser;
import com.clarity.admin.security.AdminAuthInterceptor;
import com.clarity.admin.service.AdminAuthService;
import com.clarity.admin.service.AdminAuthServiceImpl;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(AdminAuthController.class)
@Import(AdminAuthInterceptor.class)
@TestPropertySource(properties = "clarity.admin.session.cookie-secure=true")
class AdminAuthControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockBean
    private AdminAuthService adminAuthService;

    @Test
    @DisplayName("POST /api/v1/admin/auth/login sets HttpOnly Secure SameSite=Strict cookie")
    void shouldSetSecureSessionCookieOnLogin() throws Exception {
        AdminUserDTO userDto = AdminUserDTO.builder()
                .id(UUID.randomUUID())
                .email("admin@clarity.local")
                .name("Clarity Admin")
                .role("ADMIN")
                .active(true)
                .build();
        AdminAuthResponse response = AdminAuthResponse.builder()
                .token("clra_secret_session_token")
                .expiresAt(Instant.now().plus(Duration.ofHours(12)))
                .admin(userDto)
                .build();

        when(adminAuthService.login(any(AdminLoginRequest.class))).thenReturn(response);
        when(adminAuthService.getSessionTtl()).thenReturn(Duration.ofHours(12));

        AdminLoginRequest req = AdminLoginRequest.builder()
                .email("admin@clarity.local")
                .password("StrongPassword123!")
                .build();

        mockMvc.perform(post("/api/v1/admin/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, Matchers.containsString("no-store")))
                .andExpect(header().string(HttpHeaders.SET_COOKIE, Matchers.allOf(
                        Matchers.containsString(AdminAuthServiceImpl.SESSION_COOKIE_NAME + "=clra_secret_session_token"),
                        Matchers.containsString("HttpOnly"),
                        Matchers.containsString("Secure"),
                        Matchers.containsString("SameSite=Strict"),
                        Matchers.containsString("Path=/api/v1/admin")
                )))
                .andExpect(jsonPath("$.admin.email").value("admin@clarity.local"))
                .andExpect(jsonPath("$.token").value("clra_secret_session_token"));
    }

    @Test
    @DisplayName("POST /api/v1/admin/auth/logout revokes session and clears cookie")
    void shouldClearCookieAndLogout() throws Exception {
        mockMvc.perform(post("/api/v1/admin/auth/logout")
                        .cookie(new Cookie(AdminAuthServiceImpl.SESSION_COOKIE_NAME, "clra_active")))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.SET_COOKIE, Matchers.allOf(
                        Matchers.containsString(AdminAuthServiceImpl.SESSION_COOKIE_NAME + "="),
                        Matchers.containsString("Max-Age=0")
                )));

        verify(adminAuthService).logout("clra_active");
    }

    @Test
    @DisplayName("GET /api/v1/admin/auth/me requires authentication")
    void shouldRejectUnauthenticatedMe() throws Exception {
        mockMvc.perform(get("/api/v1/admin/auth/me"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("GET /api/v1/admin/auth/me returns authenticated admin profile")
    void shouldReturnAuthenticatedAdmin() throws Exception {
        UUID id = UUID.randomUUID();
        AdminUser admin = AdminUser.builder()
                .id(id)
                .email("admin@clarity.local")
                .name("Clarity Admin")
                .role("ADMIN")
                .active(true)
                .build();
        AdminUserDTO dto = AdminUserDTO.builder()
                .id(id)
                .email("admin@clarity.local")
                .name("Clarity Admin")
                .role("ADMIN")
                .active(true)
                .build();

        when(adminAuthService.authenticateSession("clra_valid")).thenReturn(admin);
        when(adminAuthService.getAdminUserDTO(admin)).thenReturn(dto);

        mockMvc.perform(get("/api/v1/admin/auth/me")
                        .cookie(new Cookie(AdminAuthServiceImpl.SESSION_COOKIE_NAME, "clra_valid")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("admin@clarity.local"))
                .andExpect(jsonPath("$.role").value("ADMIN"));
    }
}
