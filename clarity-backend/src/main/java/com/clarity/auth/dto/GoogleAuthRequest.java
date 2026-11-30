package com.clarity.auth.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.*;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class GoogleAuthRequest {

    @NotBlank(message = "idToken is required")
    @Schema(description = "Google ID token obtained from native Google Sign-In")
    private String idToken;

    @Schema(description = "User email (optional fallback)")
    private String email;

    @Schema(description = "User display name (optional fallback)")
    private String name;

    @Schema(description = "User profile photo URL (optional fallback)")
    private String avatarUrl;

    @Size(max = 128, message = "deviceKey must not exceed 128 characters")
    @Pattern(regexp = "^(?:|[A-Za-z0-9._:-]{16,128})$", message = "deviceKey format is invalid")
    @Schema(description = "Optional hashed persistent device key to link this device to the user")
    private String deviceKey;

    @Size(max = 128, message = "anonymousUserId must not exceed 128 characters")
    @Pattern(regexp = "^(?:|[A-Za-z0-9._:-]{8,128})$", message = "anonymousUserId format is invalid")
    @Schema(description = "Optional anonymous user ID to merge devices after sign-in")
    private String anonymousUserId;
}
