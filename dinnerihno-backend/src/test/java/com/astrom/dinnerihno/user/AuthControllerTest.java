package com.astrom.dinnerihno.user;

import com.astrom.dinnerihno.mapper.DtoMapper;
import com.astrom.dinnerihno.security.CustomUserDetailsService;
import com.astrom.dinnerihno.security.CustomUserPrincipal;
import com.astrom.dinnerihno.security.SecurityConfig;
import com.astrom.dinnerihno.security.TestTransactionManager;
import com.astrom.dinnerihno.setting.SettingService;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.HttpSessionEvent;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.session.SessionRegistry;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.security.web.csrf.XorCsrfTokenRequestAttributeHandler;
import org.springframework.security.web.session.HttpSessionEventPublisher;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.ResultMatcher;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import org.springframework.web.util.HttpSessionMutexListener;

import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.httpBasic;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.security.web.context.HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.cookie;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringJUnitWebConfig(AuthControllerTest.WebConfig.class)
class AuthControllerTest {
    @Configuration(proxyBeanMethods = false)
    @EnableWebMvc
    @EnableTransactionManagement
    @Import({SecurityConfig.class, CustomUserDetailsService.class, AuthController.class,
            UserController.class, UserService.class, DtoMapper.class, TestTransactionManager.class})
    static class WebConfig {
    }

    private static final String USERNAME = "member";
    private static final String PASSWORD = "test-password";
    private static final String CSRF_HEADER = "X-CSRF-TOKEN";

    @MockitoBean
    private UserRepository users;
    @MockitoBean
    private SettingService settings;
    @Autowired
    private PasswordEncoder encoder;
    @Autowired
    private SessionRegistry registry;
    @Autowired
    private HttpSessionEventPublisher publisher;
    @Autowired
    private HttpSessionMutexListener mutexListener;
    private MockMvc mvc;

    @BeforeEach
    void setUp(@Autowired WebApplicationContext context) {
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void loginRotatesSessionAndCsrfTokenAndLogoutInvalidatesBoth() throws Exception {
        existingAccount(true);
        MockHttpSession session = new MockHttpSession();
        String originalId = session.getId();
        String originalToken = fetchCsrf(session);

        session = login(session, originalToken);
        assertNotEquals(originalId, session.getId());
        mvc.perform(get("/api/auth/me").session(session))
                .andExpect(status().isOk())
                .andExpect(content().json("""
                        {"id":42,"firstName":"Test","lastName":"Member",
                         "username":"member","role":"USER","active":true}
                        """, JsonCompareMode.STRICT));

        expectCsrfFailure(post("/api/auth/logout").session(session), originalToken);
        String currentToken = fetchCsrf(session);
        mvc.perform(post("/api/auth/logout").session(session).header(CSRF_HEADER, currentToken))
                .andExpect(status().isNoContent())
                .andExpect(header().doesNotExist(HttpHeaders.LOCATION))
                .andExpect(cookie().maxAge("JSESSIONID", 0));
        assertTrue(session.isInvalid());
        expectUnauthorized(get("/api/auth/me"));
        expectCsrfFailure(loginForm(PASSWORD), currentToken);
    }

    @Test
    void tokenOwnerFollowsTheAuthenticatedAccountAndIsAbsentForGuests() throws Exception {
        User first = existingAccount(true);
        User other = existingAccount(84L, "other", true);
        MockHttpSession session = new MockHttpSession();
        mvc.perform(get("/api/auth/csrf").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accountId").isEmpty());

        mvc.perform(loginForm(PASSWORD).session(session).header(CSRF_HEADER, fetchCsrf(session)))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Account-Id", first.getId().toString()));
        mvc.perform(get("/api/auth/csrf").session(session))
                .andExpect(jsonPath("$.accountId").value(first.getId().intValue()));
        String oldToken = fetchCsrf(session);
        mvc.perform(loginForm(other.getUsername(), PASSWORD).session(session).header(CSRF_HEADER, oldToken))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Account-Id", other.getId().toString()));
        mvc.perform(get("/api/auth/csrf").session(session))
                .andExpect(jsonPath("$.accountId").value(other.getId().intValue()));
        expectCsrfFailure(post("/api/auth/logout").session(session), oldToken);
        expectAccount(session, other);
    }

    @Test
    void firstCsrfReadAfterRevocationExpiresOldSessionAndNextReadAllowsLogin() throws Exception {
        User user = existingAccount(true);
        when(users.save(user)).thenReturn(user);
        MockHttpSession old = loginAs(user);
        mvc.perform(updateProfile(old, "renamed")).andExpect(status().isOk());
        expectUnauthorized(get("/api/auth/csrf").session(old));
        assertTrue(old.isInvalid());
        when(users.findByUsernameIgnoreCase("renamed")).thenReturn(Optional.of(user));
        expectAccount(loginAs(user), user);
    }

    @Test
    void csrfWaitsForLoginToPublishItsAccount() throws Exception {
        User member = existingAccount(true);
        PausedLoginSession session = new PausedLoginSession();
        String token = fetchCsrf(session);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var login = pool.submit(() -> login(session, token));
            assertTrue(session.saving.await(5, TimeUnit.SECONDS));
            var started = new CountDownLatch(1);
            var read = pool.submit(() -> mvc.perform(get("/api/auth/csrf").session(session).with(request -> {
                started.countDown();
                return request;
            })).andExpect(status().isOk())
                    .andExpect(jsonPath("$.token").isNotEmpty())
                    .andExpect(jsonPath("$.accountId").value(member.getId().intValue())));
            assertTrue(started.await(5, TimeUnit.SECONDS));
            assertThrows(TimeoutException.class, () -> read.get(250, TimeUnit.MILLISECONDS));
            session.resume.countDown();
            login.get(5, TimeUnit.SECONDS);
            read.get(5, TimeUnit.SECONDS);
        } finally {
            session.resume.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void overlappingLoginKeepsLastAccountInBothRegistryAndSecurityContext() throws Exception {
        User other = existingAccount(84L, "other", true);
        PausedLoginSession session = new PausedLoginSession();

        String previousId = overlapLogin(session, loginForm(other.getUsername(), PASSWORD), status().isOk());

        assertNotEquals(previousId, session.getId());
        assertNull(registry.getSessionInformation(previousId));
        SecurityContext saved = assertInstanceOf(SecurityContext.class, session.getAttribute(SPRING_SECURITY_CONTEXT_KEY));
        var registered = registry.getSessionInformation(session.getId());
        assertNotNull(registered);
        assertFalse(registered.isExpired());
        assertEquals(new CustomUserPrincipal(other), registered.getPrincipal());
        assertEquals(registered.getPrincipal(), saved.getAuthentication().getPrincipal());
        expectAccount(session, other);
    }

    @Test
    void overlappingLogoutInvalidatesTheSessionOnlyAfterLoginSavesItsContext() throws Exception {
        PausedLoginSession session = new PausedLoginSession();

        String registeredId = overlapLogin(session, post("/api/auth/logout"), status().isNoContent());

        assertTrue(session.isInvalid());
        assertNull(registry.getSessionInformation(registeredId));
        expectUnauthorized(get("/api/auth/me"));
    }

    private String overlapLogin(PausedLoginSession session, MockHttpServletRequestBuilder next,
                                ResultMatcher expected) throws Exception {
        User first = existingAccount(true);
        User independent = existingAccount(126L, "independent", true);
        String token = fetchCsrf(session);
        var pool = Executors.newFixedThreadPool(3);
        try {
            var login = pool.submit(() -> login(session, token));
            assertTrue(session.saving.await(5, TimeUnit.SECONDS));
            String registeredId = session.getId();
            assertEquals(new CustomUserPrincipal(first), registry.getSessionInformation(registeredId).getPrincipal());

            // Spring has rotated the token before saving the first authentication.
            CountDownLatch started = new CountDownLatch(1);
            next.session(session).header(CSRF_HEADER, tokenDuringLogin(session)).with(request -> {
                started.countDown();
                return request;
            });
            var overlapping = pool.submit(() -> mvc.perform(next).andExpect(expected));
            assertTrue(started.await(5, TimeUnit.SECONDS));
            var parallel = pool.submit(() -> loginAs(independent));
            expectAccount(parallel.get(5, TimeUnit.SECONDS), independent);
            assertThrows(TimeoutException.class, () -> overlapping.get(250, TimeUnit.MILLISECONDS));

            session.resume.countDown();
            login.get(5, TimeUnit.SECONDS);
            overlapping.get(5, TimeUnit.SECONDS);
            return registeredId;
        } finally {
            session.resume.countDown();
            pool.shutdownNow();
        }
    }

    // The real GET now waits for this login. Prepare a valid token directly with Spring
    // so the existing concurrency tests still exercise the second POST while login is paused.
    private String tokenDuringLogin(MockHttpSession session) {
        var request = new MockHttpServletRequest();
        request.setSession(session);
        var response = new MockHttpServletResponse();
        var deferred = new HttpSessionCsrfTokenRepository().loadDeferredToken(request, response);
        new XorCsrfTokenRequestAttributeHandler().handle(request, response, deferred::get);
        return ((CsrfToken) request.getAttribute(CsrfToken.class.getName())).getToken();
    }

    // MockMvc has no servlet container to deliver session lifecycle events.
    private class PausedLoginSession extends MockHttpSession {
        private final CountDownLatch saving = new CountDownLatch(1);
        private final CountDownLatch resume = new CountDownLatch(1);

        PausedLoginSession() {
            super(mvc.getDispatcherServlet().getServletContext());
            mutexListener.sessionCreated(new HttpSessionEvent(this));
        }

        @Override
        public String changeSessionId() {
            String previous = getId();
            String current = super.changeSessionId();
            publisher.sessionIdChanged(new HttpSessionEvent(this), previous);
            return current;
        }

        @Override
        public void invalidate() {
            HttpSessionEvent event = new HttpSessionEvent(this);
            publisher.sessionDestroyed(event);
            mutexListener.sessionDestroyed(event);
            super.invalidate();
        }

        @Override
        public void setAttribute(String name, Object value) {
            if (SPRING_SECURITY_CONTEXT_KEY.equals(name) && saving.getCount() > 0
                    && value instanceof SecurityContext context && context.getAuthentication() != null) {
                saving.countDown();
                try {
                    assertTrue(resume.await(15, TimeUnit.SECONDS));
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError(e);
                }
            }
            super.setAttribute(name, value);
        }
    }

    @Test
    void loginTrimsUsernameButRequiresPasswordIncludingOuterSpaces() throws Exception {
        User account = existingAccount(true);
        String password = " " + PASSWORD + " ";
        account.setPassword(encoder.encode(password));
        MockHttpSession session = new MockHttpSession();

        expectUnauthorized(loginForm(PASSWORD).session(session).header(CSRF_HEADER, fetchCsrf(session)));
        mvc.perform(loginForm(" \t" + USERNAME + " ", password)
                        .session(session).header(CSRF_HEADER, fetchCsrf(session)))
                .andExpect(status().isOk());
        mvc.perform(get("/api/auth/me").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value(USERNAME));
    }

    @Test
    void wrongPasswordReturnsUnauthorized() throws Exception {
        existingAccount(true);
        MockHttpSession session = new MockHttpSession();
        expectUnauthorized(loginForm("wrong-password").session(session).header(CSRF_HEADER, fetchCsrf(session)));
        expectUnauthorized(get("/api/auth/me").session(session));
    }

    @Test
    void inactiveAccountCannotLogIn() throws Exception {
        existingAccount(false);
        MockHttpSession session = new MockHttpSession();
        expectUnauthorized(loginForm(PASSWORD).session(session).header(CSRF_HEADER, fetchCsrf(session)));
    }

    @Test
    void meRejectsAnAccountDeactivatedAfterLogin() throws Exception {
        User account = existingAccount(true);
        MockHttpSession session = new MockHttpSession();
        session = login(session, fetchCsrf(session));
        account.setActive(false);

        expectUnauthorized(get("/api/auth/me").session(session));
    }

    @Test
    void meRejectsDeletedAccountEvenWhenUsernameIsReused() throws Exception {
        User member = existingAccount(true);
        MockHttpSession session = loginAs(member);
        when(users.findById(member.getId())).thenReturn(Optional.empty());
        existingAccount(84L, USERNAME, true);

        expectUnauthorized(get("/api/auth/me").session(session));
    }

    @Test
    void revocationEndsAllExistingSessionsOnlyForTheAffectedAccount() throws Exception {
        User member = existingAccount(true);
        User admin = existingAccount(84L, "admin", true);
        admin.setRole(UserRole.ADMIN);
        when(users.save(member)).thenReturn(member);
        MockHttpSession first = loginAs(member);
        MockHttpSession second = loginAs(member);
        MockHttpSession unaffected = loginAs(admin);
        assertNotEquals(first.getId(), second.getId());
        expectAccount(first, member);
        expectAccount(second, member);
        expectAccount(unaffected, admin);

        // Reactivate before either request, so the active check alone cannot satisfy the test.
        for (boolean active : new boolean[]{false, true}) {
            mvc.perform(put("/api/users/{id}/active", member.getId())
                            .session(unaffected).header(CSRF_HEADER, fetchCsrf(unaffected))
                            .contentType(MediaType.APPLICATION_JSON).content("{\"active\":" + active + "}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.active").value(active));
        }

        expectUnauthorized(get("/api/auth/me").session(first));
        expectUnauthorized(get("/api/auth/me").session(second));
        expectAccount(unaffected, admin);
        expectAccount(loginAs(member), member);
    }

    @Test
    void onlyASuccessfulUsernameChangeEndsTheCurrentSession() throws Exception {
        User member = existingAccount(true);
        when(users.save(member)).thenReturn(member);
        when(users.existsByUsernameIgnoreCaseAndIdNot("taken", member.getId())).thenReturn(true);
        MockHttpSession session = loginAs(member);

        mvc.perform(updateProfile(session, "  ")).andExpect(status().isBadRequest());
        expectAccount(session, member);
        mvc.perform(updateProfile(session, "taken")).andExpect(status().isConflict());
        expectAccount(session, member);
        mvc.perform(updateProfile(session, " member ")).andExpect(status().isOk())
                .andExpect(jsonPath("$.firstName").value("Updated"));
        expectAccount(session, member);

        mvc.perform(updateProfile(session, "renamed")).andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("renamed"));
        expectUnauthorized(get("/api/users/my-page").session(session));
    }

    private MockHttpServletRequestBuilder updateProfile(MockHttpSession session, String username) throws Exception {
        return put("/api/users/my-page/42").session(session).header(CSRF_HEADER, fetchCsrf(session))
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"username":"%s","firstName":"Updated","lastName":"Member"}
                        """.formatted(username));
    }

    @Test
    void basicCredentialsAloneDoNotAuthenticate() throws Exception {
        existingAccount(true);
        expectUnauthorized(get("/api/auth/me").with(httpBasic(USERNAME, PASSWORD)));
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = "invalid")
    void loginAndRegistrationRequireValidCsrfBeforeAccessingUserData(String token) throws Exception {
        MockHttpSession session = new MockHttpSession();
        fetchCsrf(session);

        expectCsrfFailure(loginForm(PASSWORD).session(session), token);
        expectCsrfFailure(registration().session(session), token);

        verifyNoInteractions(users, settings);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = "invalid")
    void rejectedLogoutKeepsAuthenticatedSession(String token) throws Exception {
        existingAccount(true);
        MockHttpSession session = new MockHttpSession();
        session = login(session, fetchCsrf(session));
        fetchCsrf(session);

        expectCsrfFailure(post("/api/auth/logout").session(session), token);

        mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk());
    }

    @Test
    void disabledRegistrationIsForbiddenWithoutCsrfErrorOrAccountWrite() throws Exception {
        when(settings.isUserRegistrationAllowed()).thenReturn(false);
        MockHttpSession session = new MockHttpSession();
        mvc.perform(registration().session(session).header(CSRF_HEADER, fetchCsrf(session)))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist("X-Error-Code"));
        verifyNoInteractions(users);
    }

    @Test
    void anonymousRegistrationWithValidCsrfReachesRegistrationService() throws Exception {
        when(settings.isUserRegistrationAllowed()).thenReturn(true);
        when(users.save(any(User.class))).thenAnswer(call -> {
            User saved = call.getArgument(0);
            saved.setId(123L);
            return saved;
        });
        MockHttpSession session = new MockHttpSession();

        mvc.perform(registration().session(session).header(CSRF_HEADER, fetchCsrf(session)))
                .andExpect(status().isOk())
                .andExpect(content().json("""
                        {"id":123,"username":"new-member","firstName":"New","lastName":"Member",
                         "role":"USER","active":false}
                        """, JsonCompareMode.STRICT));
        verify(users).save(any(User.class));
    }

    private String fetchCsrf(MockHttpSession session) throws Exception {
        MvcResult result = mvc.perform(get("/api/auth/csrf").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.headerName").value(CSRF_HEADER))
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andReturn();
        return JsonPath.read(result.getResponse().getContentAsString(), "$.token");
    }

    private void expectAccount(MockHttpSession session, User user) throws Exception {
        mvc.perform(get("/api/auth/me").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(user.getId().intValue()))
                .andExpect(jsonPath("$.username").value(user.getUsername()));
    }

    private MockHttpSession loginAs(User user) throws Exception {
        MockHttpSession session = new MockHttpSession();
        return login(session, fetchCsrf(session), user.getUsername());
    }

    private MockHttpSession login(MockHttpSession session, String token) throws Exception {
        return login(session, token, USERNAME);
    }

    private MockHttpSession login(MockHttpSession session, String token, String username) throws Exception {
        MvcResult result = mvc.perform(loginForm(username, PASSWORD).session(session).header(CSRF_HEADER, token))
                .andExpect(status().isOk())
                .andExpect(header().doesNotExist(HttpHeaders.LOCATION))
                .andReturn();
        return (MockHttpSession) result.getRequest().getSession(false);
    }

    private MockHttpServletRequestBuilder loginForm(String password) {
        return loginForm(USERNAME, password);
    }

    private MockHttpServletRequestBuilder loginForm(String username, String password) {
        return post("/api/auth/login")
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .param("username", username)
                .param("password", password);
    }

    private MockHttpServletRequestBuilder registration() {
        return post("/api/users/create").contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"username":"new-member","password":"Registration-password","email":"new@example.org",
                         "firstName":"New","lastName":"Member"}
                        """);
    }

    private void expectCsrfFailure(MockHttpServletRequestBuilder request, String token) throws Exception {
        if (token != null) {
            request.header(CSRF_HEADER, token);
        }
        mvc.perform(request)
                .andExpect(status().isForbidden())
                .andExpect(header().string("X-Error-Code", "CSRF_INVALID"));
    }

    private void expectUnauthorized(RequestBuilder request) throws Exception {
        mvc.perform(request)
                .andExpect(status().isUnauthorized())
                .andExpect(content().string(""))
                .andExpect(header().doesNotExist(HttpHeaders.LOCATION))
                .andExpect(header().doesNotExist(HttpHeaders.WWW_AUTHENTICATE));
    }

    private User existingAccount(boolean active) {
        return existingAccount(42L, USERNAME, active);
    }

    private User existingAccount(Long id, String username, boolean active) {
        User user = new User();
        user.setId(id);
        user.setUsername(username);
        user.setFirstName("Test");
        user.setLastName("Member");
        user.setActive(active);
        user.setRole(UserRole.USER);
        user.setPassword(encoder.encode(PASSWORD));
        when(users.findByUsernameIgnoreCase(username)).thenReturn(Optional.of(user));
        when(users.findById(id)).thenReturn(Optional.of(user));
        return user;
    }
}
