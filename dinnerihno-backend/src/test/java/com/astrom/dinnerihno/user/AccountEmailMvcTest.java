package com.astrom.dinnerihno.user;

import com.astrom.dinnerihno.setting.SettingService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringJUnitWebConfig({AuthControllerTest.WebConfig.class, AccountEmailController.class,
        AccountEmailService.class, EmailLimits.class})
class AccountEmailMvcTest {
    @MockitoBean private UserRepository users;
    @MockitoBean private SettingService settings;
    @MockitoBean private AccountMailer mailer;
    private MockMvc mvc;

    @BeforeEach
    void setUp(@Autowired WebApplicationContext context) {
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void anonymousClientsNeedCsrfAndCannotReadOrChangeTheProfile() throws Exception {
        for (String action : new String[]{"forgot-password", "verify-email", "reset-password"}) {
            mvc.perform(post("/api/auth/" + action).contentType(MediaType.APPLICATION_JSON).content("{}"))
                    .andExpect(status().isForbidden()).andExpect(header().string("X-Error-Code", "CSRF_INVALID"));
            mvc.perform(post("/api/auth/" + action).with(csrf())
                    .contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/users/my-page/email")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/users/my-page/email").with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
        verifyNoInteractions(users);
    }

    @Test
    void recoveryReturnsEmptyAcceptedEvenWhenThrottledAndDefersTheLookup() throws Exception {
        for (int i = 0; i < 4; i++) {
            mvc.perform(post("/api/auth/forgot-password").with(csrf())
                    .contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"Member@Example.org\"}"))
                    .andExpect(status().isAccepted()).andExpect(content().string(""));
        }
        verify(mailer, times(3)).enqueue(any());
        verifyNoInteractions(users);
    }
}
