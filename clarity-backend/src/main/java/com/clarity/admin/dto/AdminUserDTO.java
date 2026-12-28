package com.clarity.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.UUID;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AdminUserDTO {
    private UUID id;
    private String email;
    private String name;
    private String role;
    private boolean active;
    private Instant createdAt;
    private Instant lastLoginAt;
}
