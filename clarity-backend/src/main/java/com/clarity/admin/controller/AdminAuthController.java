package com.clarity.admin.controller;

import com.clarity.admin.dto.*;
import com.clarity.admin.entity.AdminUser;
import com.clarity.admin.security.AdminAuthInterceptor;
import com.clarity.admin.service.AdminAuthService;
import com.clarity.admin.service.AdminAuthServiceImpl;
import com.clarity.exception.ApiException;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/admin/auth")
@Tag(name = "Admin Auth", description = "Admin console authentication and account management endpoints")
public class AdminAuthController {

    private final AdminAuthService adminAuthService;
    private final boolean cookieSecure;

    public AdminAuthController(
            AdminAuthService adminAuthService,
            @Value("${clarity.admin.session.cookie-secure:true}") boolean cookieSecure) {
        this.adminAuthService = adminAuthService;
        this.cookieSecure = cookieSecure;
    }

    @PostMapping("/login")
    @Operation(summary = "Sign in to the admin console with email and password")
    public ResponseEntity<AdminAuthResponse> login(@Valid @RequestBody AdminLoginRequest request) {
        AdminAuthResponse response = adminAuthService.login(request);
        ResponseCookie cookie = buildSessionCookie(response.getToken(), adminAuthService.getSessionTtl());
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, cookie.toString())
                .cacheControl(CacheControl.noStore())
                .body(response);
    }

    @PostMapping("/logout")
    @Operation(summary = "Sign out and revoke the current admin session")
    public ResponseEntity<Map<String, String>> logout(HttpServletRequest request) {
        try {
            AdminAuthInterceptor.ExtractedToken extracted = AdminAuthInterceptor.extractToken(request);
            if (extracted != null) {
                adminAuthService.logout(extracted.token());
            }
        } catch (ApiException ignored) {
            // Always clear cookie and succeed on logout even if header is malformed
        }
        ResponseCookie clearCookie = buildSessionCookie("", Duration.ZERO);
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, clearCookie.toString())
                .cacheControl(CacheControl.noStore())
                .body(Map.of("message", "Signed out"));
    }

    @GetMapping("/me")
    @Operation(summary = "Get the currently authenticated admin user")
    public ResponseEntity<AdminUserDTO> me(HttpServletRequest request) {
        AdminUser admin = requireAuthenticatedAdmin(request);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(adminAuthService.getAdminUserDTO(admin));
    }

    @PostMapping("/change-password")
    @Operation(summary = "Change password for the current admin and rotate sessions")
    public ResponseEntity<AdminAuthResponse> changePassword(
            HttpServletRequest request,
            @Valid @RequestBody ChangeAdminPasswordRequest body) {
        AdminUser admin = requireAuthenticatedAdmin(request);
        AdminAuthResponse response = adminAuthService.changePassword(admin.getId(), body);
        ResponseCookie cookie = buildSessionCookie(response.getToken(), adminAuthService.getSessionTtl());
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, cookie.toString())
                .cacheControl(CacheControl.noStore())
                .body(response);
    }

    @GetMapping("/users")
    @Operation(summary = "List all admin accounts")
    public ResponseEntity<List<AdminUserDTO>> listUsers(HttpServletRequest request) {
        requireAuthenticatedAdmin(request);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(adminAuthService.listAdminUsers());
    }

    @PostMapping("/users")
    @Operation(summary = "Create a new admin account")
    public ResponseEntity<AdminUserDTO> createUser(
            HttpServletRequest request,
            @Valid @RequestBody CreateAdminUserRequest body) {
        requireAuthenticatedAdmin(request);
        AdminUserDTO created = adminAuthService.createAdminUser(body);
        return ResponseEntity.status(HttpStatus.CREATED)
                .cacheControl(CacheControl.noStore())
                .body(created);
    }

    private AdminUser requireAuthenticatedAdmin(HttpServletRequest request) {
        Object attr = request.getAttribute(AdminAuthInterceptor.AUTHENTICATED_ADMIN_ATTR);
        if (attr instanceof AdminUser admin) {
            return admin;
        }
        throw new ApiException("Authentication required", HttpStatus.UNAUTHORIZED);
    }

    private ResponseCookie buildSessionCookie(String token, Duration maxAge) {
        return ResponseCookie.from(AdminAuthServiceImpl.SESSION_COOKIE_NAME, token)
                .httpOnly(true)
                .secure(cookieSecure)
                .sameSite("Strict")
                .path("/api/v1/admin")
                .maxAge(maxAge)
                .build();
    }
}
