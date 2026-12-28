package com.clarity.health;

import com.clarity.health.controller.HealthController;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(HealthController.class)
class HealthControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    @DisplayName("GET /api/v1/health should return 200 with status UP and service clarity-backend")
    void shouldReturnHealthStatusUp() throws Exception {
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.service").value("clarity-backend"));
    }

    @Test
    @DisplayName("GET /test should return 200 with status UP and service clarity-backend")
    void shouldReturnOkForTestWakeUpEndpoint() throws Exception {
        mockMvc.perform(get("/test"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.service").value("clarity-backend"));
    }

    @Test
    @DisplayName("HEAD /test should return 200 for cron wake-up checks")
    void shouldReturnOkForHeadTestWakeUpEndpoint() throws Exception {
        mockMvc.perform(head("/test"))
                .andExpect(status().isOk());
    }
}
