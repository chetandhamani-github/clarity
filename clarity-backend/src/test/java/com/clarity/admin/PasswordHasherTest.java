package com.clarity.admin;

import com.clarity.admin.security.PasswordHasher;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PasswordHasherTest {

    private final PasswordHasher hasher = new PasswordHasher();

    @Test
    @DisplayName("hash produces unique salted PBKDF2 digests and verifies matching password")
    void shouldHashAndVerifyPassword() {
        String h1 = hasher.hash("SuperSecretAdminPass!1");
        String h2 = hasher.hash("SuperSecretAdminPass!1");

        assertThat(h1).startsWith("pbkdf2_sha256$");
        assertThat(h1).isNotEqualTo(h2);
        assertThat(hasher.verify("SuperSecretAdminPass!1", h1)).isTrue();
        assertThat(hasher.verify("SuperSecretAdminPass!1", h2)).isTrue();
        assertThat(hasher.verify("WrongPassword!1", h1)).isFalse();
    }

    @Test
    @DisplayName("verify returns false for malformed hashes or blank passwords")
    void shouldRejectInvalidInputs() {
        assertThat(hasher.verify("", "pbkdf2_sha256$210000$abcd$efgh")).isFalse();
        assertThat(hasher.verify("validpass123", "not-a-valid-hash")).isFalse();
        assertThat(hasher.verify("validpass123", null)).isFalse();
        assertThatThrownBy(() -> hasher.hash("")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> hasher.hash("x".repeat(200))).isInstanceOf(IllegalArgumentException.class);
    }
}
