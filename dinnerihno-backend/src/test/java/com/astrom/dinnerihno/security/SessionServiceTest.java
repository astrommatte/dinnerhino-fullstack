package com.astrom.dinnerihno.security;

import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserRole;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.session.SessionRegistryImpl;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.junit.jupiter.api.Assertions.*;

class SessionServiceTest {
    private final SessionRegistryImpl registry = new SessionRegistryImpl();
    private final SessionService sessions = new SessionService(registry);

    private final TransactionTemplate transactions = new TransactionTemplate(new TestTransactionManager());

    @Test
    void accountIdentitySurvivesRenameAndCredentialErasure() {
        CustomUserPrincipal before = principal(1L, "original");
        CustomUserPrincipal after = principal(1L, "renamed");
        registry.registerNewSession("one", before);
        before.eraseCredentials();

        assertNull(before.getPassword());
        assertEquals(before, after);
        assertEquals(1, registry.getAllSessions(after, false).size());
        assertNotEquals(before, principal(2L, "original"));
    }

    @Test
    void onlyCommittedChangesExpireSessionsAndReusedNamesAreIndependent() {
        registry.registerNewSession("old", principal(1L, "member"));
        registry.registerNewSession("other", principal(2L, "member"));

        transactions.executeWithoutResult(status -> {
            sessions.revokeAfterCommit(1L);
            status.setRollbackOnly();
        });
        assertFalse(registry.getSessionInformation("old").isExpired());

        transactions.executeWithoutResult(status -> {
            sessions.revokeAfterCommit(1L);
            assertFalse(registry.getSessionInformation("old").isExpired());
        });
        assertTrue(registry.getSessionInformation("old").isExpired());
        assertFalse(registry.getSessionInformation("other").isExpired());
    }

    @Test
    void passwordChangeWaitsForLoginToRegisterAndThenRevokesIt() throws Exception {
        var adminRequest = new MockHttpServletRequest("PUT", "/api/users/1/password");
        var admin = principal(2L, "admin");
        registry.registerNewSession(adminRequest.getSession().getId(), admin);
        AccountAccess access = new AccountAccess(registry, adminRequest);
        LoginLockFilter filter = new LoginLockFilter(access.loginLock());
        var pool = Executors.newFixedThreadPool(2);
        CountDownLatch authenticating = new CountDownLatch(1);
        CountDownLatch register = new CountDownLatch(1);
        CountDownLatch updating = new CountDownLatch(1);
        try {
            var login = pool.submit(() -> {
                filter.doFilter(new MockHttpServletRequest("POST", "/api/auth/login"),
                        new MockHttpServletResponse(), (request, response) -> {
                            authenticating.countDown();
                            try {
                                assertTrue(register.await(10, TimeUnit.SECONDS));
                            } catch (InterruptedException e) {
                                Thread.currentThread().interrupt();
                                throw new AssertionError(e);
                            }
                            registry.registerNewSession("pending", principal(1L, "member"));
                        });
                return null;
            });
            assertTrue(authenticating.await(5, TimeUnit.SECONDS));
            var change = pool.submit(() -> {
                SecurityContextHolder.getContext().setAuthentication(
                        UsernamePasswordAuthenticationToken.authenticated(admin, null, admin.getAuthorities()));
                try {
                    updating.countDown();
                    return access.changeAccount(() -> transactions.execute(status -> {
                        sessions.revokeAfterCommit(1L);
                        return null;
                    }));
                } finally {
                    SecurityContextHolder.clearContext();
                }
            });
            assertTrue(updating.await(5, TimeUnit.SECONDS));
            assertThrows(TimeoutException.class, () -> change.get(200, TimeUnit.MILLISECONDS));
            register.countDown();
            login.get(5, TimeUnit.SECONDS);
            change.get(5, TimeUnit.SECONDS);
            assertTrue(registry.getSessionInformation("pending").isExpired());
        } finally {
            register.countDown();
            pool.shutdownNow();
        }
    }

    private CustomUserPrincipal principal(Long id, String username) {
        User user = new User();
        user.setId(id);
        user.setUsername(username);
        user.setRole(UserRole.USER);
        user.setPassword("test-hash");
        user.setActive(true);
        return new CustomUserPrincipal(user);
    }
}
