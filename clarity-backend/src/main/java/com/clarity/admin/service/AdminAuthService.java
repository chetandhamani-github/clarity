package com.clarity.admin.service;

import com.clarity.admin.dto.*;
import com.clarity.admin.entity.AdminUser;

import java.time.Duration;
import java.util.List;
import java.util.UUID;

public interface AdminAuthService {

    AdminAuthResponse login(AdminLoginRequest request);

    void logout(String rawToken);

    AdminUser authenticateSession(String rawToken);

    AdminUserDTO getAdminUserDTO(AdminUser user);

    AdminAuthResponse changePassword(UUID adminUserId, ChangeAdminPasswordRequest request);

    List<AdminUserDTO> listAdminUsers();

    AdminUserDTO createAdminUser(CreateAdminUserRequest request);

    void bootstrapInitialAdmin(String email, String password, String name);

    Duration getSessionTtl();
}
