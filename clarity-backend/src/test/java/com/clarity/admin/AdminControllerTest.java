package com.clarity.admin;

import com.clarity.admin.controller.AdminController;
import com.clarity.admin.dto.AdminStatsResponse;
import com.clarity.admin.entity.AdminUser;
import com.clarity.admin.security.AdminAuthInterceptor;
import com.clarity.admin.service.AdminAuthService;
import com.clarity.admin.service.AdminAuthServiceImpl;
import com.clarity.admin.service.AdminService;
import com.clarity.exception.ApiException;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageImpl;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.UUID;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(AdminController.class)
@Import(AdminAuthInterceptor.class)
class AdminControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private AdminService adminService;

    @MockBean
    private AdminAuthService adminAuthService;

    private AdminUser sampleAdmin() {
        return AdminUser.builder()
                .id(UUID.randomUUID())
                .email("admin@clarity.local")
                .name("Clarity Admin")
                .role("ADMIN")
                .active(true)
                .build();
    }

    private AdminStatsResponse sampleStats() {
        return AdminStatsResponse.builder()
                .totalDevices(42)
                .totalInstallations(55)
                .uniqueUsers(30)
                .authenticatedDevices(12)
                .activeDevicesLast7Days(15)
                .maintenanceMode(false)
                .minAppVersion("1.0.0")
                .latestAppVersion("1.0.0")
                .activeAnnouncements(1)
                .totalFeatureFlags(5)
                .databaseStatus("Connected")
                .build();
    }

    @Test
    @DisplayName("GET /api/v1/admin/stats with valid session cookie returns 200 and stats")
    void shouldReturnStatsWithValidSessionCookie() throws Exception {
        when(adminAuthService.authenticateSession("valid-session-token")).thenReturn(sampleAdmin());
        when(adminService.getStats()).thenReturn(sampleStats());

        mockMvc.perform(get("/api/v1/admin/stats")
                        .cookie(new Cookie(AdminAuthServiceImpl.SESSION_COOKIE_NAME, "valid-session-token")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalDevices").value(42))
                .andExpect(jsonPath("$.totalInstallations").value(55))
                .andExpect(jsonPath("$.uniqueUsers").value(30))
                .andExpect(jsonPath("$.authenticatedDevices").value(12))
                .andExpect(jsonPath("$.totalFeatureFlags").value(5))
                .andExpect(jsonPath("$.databaseStatus").value("Connected"));
    }

    @Test
    @DisplayName("GET /api/v1/admin/stats with valid Bearer token returns 200 and stats")
    void shouldReturnStatsWithValidBearerToken() throws Exception {
        when(adminAuthService.authenticateSession("clra_bearer")).thenReturn(sampleAdmin());
        when(adminService.getStats()).thenReturn(sampleStats());

        mockMvc.perform(get("/api/v1/admin/stats")
                        .header("Authorization", "Bearer clra_bearer"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalDevices").value(42));
    }

    @Test
    @DisplayName("GET /api/v1/admin/stats without session returns 401 Unauthorized")
    void shouldReturnUnauthorizedWithoutSession() throws Exception {
        mockMvc.perform(get("/api/v1/admin/stats"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));
    }

    @Test
    @DisplayName("GET /api/v1/admin/stats with invalid session returns 401 Unauthorized")
    void shouldReturnUnauthorizedWithInvalidSession() throws Exception {
        when(adminAuthService.authenticateSession("bad-token"))
                .thenThrow(new ApiException("Invalid or expired session", HttpStatus.UNAUTHORIZED));

        mockMvc.perform(get("/api/v1/admin/stats")
                        .header("Authorization", "Bearer bad-token"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));
    }

    @Test
    @DisplayName("GET /api/v1/admin/devices forwards page, size, and search parameters")
    void shouldForwardDeviceSearchParams() throws Exception {
        when(adminAuthService.authenticateSession("valid-token")).thenReturn(sampleAdmin());
        when(adminService.getDevices(1, 25, "pixel")).thenReturn(new PageImpl<>(List.of()));

        mockMvc.perform(get("/api/v1/admin/devices")
                        .param("page", "1")
                        .param("size", "25")
                        .param("search", "pixel")
                        .header("Authorization", "Bearer valid-token"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content").isArray());
    }
}
