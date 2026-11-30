package com.clarity.auth.service;

import com.clarity.auth.dto.AuthResponse;
import com.clarity.auth.dto.GoogleAuthRequest;
import com.clarity.auth.dto.UserDTO;

public interface AuthService {
    AuthResponse authenticateWithGoogle(GoogleAuthRequest request);

    default AuthResponse authenticateWithGoogle(GoogleAuthRequest request, String installationId, String deviceKey) {
        return authenticateWithGoogle(request);
    }

    UserDTO getCurrentUser(String authHeader);
    void logout(String authHeader);
}
