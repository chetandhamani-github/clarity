package com.clarity.admin.security;

import com.clarity.admin.service.AdminAuthService;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class AdminBootstrapRunner implements ApplicationRunner {

    private final AdminAuthService adminAuthService;

    @Value("${clarity.admin.bootstrap.email:}")
    private String bootstrapEmail;

    @Value("${clarity.admin.bootstrap.password:}")
    private String bootstrapPassword;

    @Value("${clarity.admin.bootstrap.name:Clarity Admin}")
    private String bootstrapName;

    @Override
    public void run(ApplicationArguments args) {
        adminAuthService.bootstrapInitialAdmin(bootstrapEmail, bootstrapPassword, bootstrapName);
    }
}
