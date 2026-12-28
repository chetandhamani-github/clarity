package com.clarity.admin.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ChangeAdminPasswordRequest {

    @NotBlank(message = "Current password is required")
    @Size(max = 128)
    private String currentPassword;

    @NotBlank(message = "New password is required")
    @Size(min = 10, max = 128, message = "New password must be between 10 and 128 characters")
    private String newPassword;
}
