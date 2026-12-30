package com.astrom.dinnerihno.user;

import com.astrom.dinnerihno.setting.SettingService;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.Filter;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.ResultMatcher;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.io.IOException;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringJUnitWebConfig(AuthControllerTest.WebConfig.class)
class AccountAccessMvcTest {
    @Autowired private WebApplicationContext context;
    @Autowired private PasswordEncoder encoder;
    @MockitoBean private UserRepository users;
    @MockitoBean private SettingService settings;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        User member = User.builder().id(42L).active(true).role(UserRole.USER).username("member")
                .password(encoder.encode("test-password")).build();
        when(users.findByUsernameIgnoreCase("member")).thenReturn(Optional.of(member));
        when(users.findById(42L)).thenReturn(Optional.of(member));
        when(users.save(any(User.class))).thenAnswer(call -> call.getArgument(0));
    }

    @Test
    void readingRegistrationBodyDoesNotBlockAnotherLogin() throws Exception {
        when(settings.isUserRegistrationAllowed()).thenReturn(true);
        var registration = new MockHttpSession();
        var request = post("/api/users/create").session(registration)
                .header("X-CSRF-TOKEN", csrf(registration)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"username":"new","password":"Registration-password","email":"new@example.org","firstName":"New","lastName":"Member"}
                        """);

        whileReadingBody(request, status().isOk(), () -> {
            var other = new MockHttpSession();
            login(other, "member");
            return mvc.perform(get("/api/auth/me").session(other))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(42));
        });
        verify(users).save(any(User.class));
    }

    @Test
    void aNewLoginToTheSameAccountCannotAuthorizeAnOlderProfileRequest() throws Exception {
        var session = new MockHttpSession();
        login(session, "member");
        whileReadingBody(profileUpdate(session), status().isUnauthorized(), () -> login(session, "member"));
        verify(users, never()).save(any(User.class));
        mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk());
    }

    @Test
    void passwordResetRevokesAProfileUpdateStillReadingItsBody() throws Exception {
        User admin = User.builder().id(84L).active(true).role(UserRole.ADMIN).username("admin")
                .password(encoder.encode("test-password")).build();
        when(users.findByUsernameIgnoreCase("admin")).thenReturn(Optional.of(admin));
        var memberSession = new MockHttpSession();
        var adminSession = new MockHttpSession();
        login(memberSession, "member");
        login(adminSession, "admin");

        whileReadingBody(profileUpdate(memberSession), status().isUnauthorized(), () ->
                mvc.perform(put("/api/users/42/password").session(adminSession)
                                .header("X-CSRF-TOKEN", csrf(adminSession)).contentType(MediaType.APPLICATION_JSON)
                                .content("""
                                        {"newPassword":"New-test-password"}
                                        """))
                        .andExpect(status().isNoContent()));

        // Only the password reset should reach the repository's save method.
        verify(users).save(any(User.class));
        mvc.perform(get("/api/auth/me").session(memberSession)).andExpect(status().isUnauthorized());
    }

    private RequestBuilder profileUpdate(MockHttpSession session) throws Exception {
        return put("/api/users/my-page/42").session(session)
                .header("X-CSRF-TOKEN", csrf(session)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"username":"member","firstName":"Stale","lastName":"Member"}
                        """);
    }

    private ResultActions login(MockHttpSession session, String username) throws Exception {
        return mvc.perform(post("/api/auth/login").session(session).header("X-CSRF-TOKEN", csrf(session))
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("username", username).param("password", "test-password"))
                .andExpect(status().isOk());
    }

    private String csrf(MockHttpSession session) throws Exception {
        String body = mvc.perform(get("/api/auth/csrf").session(session)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.token");
    }

    private void whileReadingBody(RequestBuilder request, ResultMatcher expected, Callable<?> concurrent)
            throws Exception {
        CountDownLatch reading = new CountDownLatch(1);
        CountDownLatch resume = new CountDownLatch(1);
        Filter delayedBody = (req, res, chain) -> chain.doFilter(new HttpServletRequestWrapper((HttpServletRequest) req) {
            @Override
            public ServletInputStream getInputStream() throws IOException {
                reading.countDown();
                try {
                    assertTrue(resume.await(15, TimeUnit.SECONDS));
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IOException(interrupted);
                }
                return super.getInputStream();
            }
        }, res);
        MockMvc slow = MockMvcBuilders.webAppContextSetup(context).addFilters(delayedBody)
                .apply(springSecurity()).build();
        var pool = Executors.newFixedThreadPool(2);
        try {
            var pending = pool.submit(() -> slow.perform(request).andExpect(expected));
            assertTrue(reading.await(5, TimeUnit.SECONDS));
            pool.submit(concurrent).get(5, TimeUnit.SECONDS);
            resume.countDown();
            pending.get(5, TimeUnit.SECONDS);
        } finally {
            resume.countDown();
            pool.shutdownNow();
        }
    }
}
