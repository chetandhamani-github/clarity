package com.clarity.common.config;

import com.clarity.admin.security.AdminAuthInterceptor;
import com.clarity.common.security.ApiProtectionInterceptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.Arrays;

@Configuration
public class WebConfig implements WebMvcConfigurer {

    private final ObjectProvider<ApiProtectionInterceptor> apiProtectionInterceptorProvider;
    private final ObjectProvider<AdminAuthInterceptor> adminAuthInterceptorProvider;
    private final String[] allowedOrigins;

    public WebConfig(
            ObjectProvider<ApiProtectionInterceptor> apiProtectionInterceptorProvider,
            ObjectProvider<AdminAuthInterceptor> adminAuthInterceptorProvider,
            @Value("${clarity.cors.allowed-origins:}") String corsAllowedOrigins) {
        this.apiProtectionInterceptorProvider = apiProtectionInterceptorProvider;
        this.adminAuthInterceptorProvider = adminAuthInterceptorProvider;
        this.allowedOrigins = corsAllowedOrigins == null
                ? new String[0]
                : Arrays.stream(corsAllowedOrigins.split(","))
                        .map(String::trim)
                        .filter(s -> !s.isEmpty())
                        .toArray(String[]::new);
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        var mapping = registry.addMapping("/api/**")
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders("Accept", "Authorization", "Content-Type", "X-Device-Key", "X-Idempotency-Key", "X-Installation-Id")
                .maxAge(3600);

        if (allowedOrigins.length > 0) {
            boolean hasWildcard = Arrays.stream(allowedOrigins).anyMatch(o -> o.contains("*"));
            if (hasWildcard) {
                mapping.allowedOriginPatterns(allowedOrigins).allowCredentials(false);
            } else {
                mapping.allowedOrigins(allowedOrigins).allowCredentials(true);
            }
        } else {
            mapping.allowedOriginPatterns("http://localhost:*", "http://127.0.0.1:*").allowCredentials(false);
        }
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        ApiProtectionInterceptor interceptor = apiProtectionInterceptorProvider.getIfAvailable();
        if (interceptor != null) {
            registry.addInterceptor(interceptor)
                    .addPathPatterns(
                            "/api/v1/ai/**",
                            "/api/v1/auth/**",
                            "/api/v1/splitwise/**",
                            "/api/v1/admin/**",
                            "/api/v1/devices/**"
                    );
        }

        AdminAuthInterceptor adminAuthInterceptor = adminAuthInterceptorProvider.getIfAvailable();
        if (adminAuthInterceptor != null) {
            registry.addInterceptor(adminAuthInterceptor)
                    .addPathPatterns("/api/v1/admin/**")
                    .excludePathPatterns(
                            "/api/v1/admin/auth/login",
                            "/api/v1/admin/auth/logout"
                    );
        }
    }
}
