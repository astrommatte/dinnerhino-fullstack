package com.astrom.dinnerihno.security;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.session.SessionInformation;
import org.springframework.security.core.session.SessionRegistry;
import org.springframework.web.server.ResponseStatusException;

import java.util.concurrent.locks.Lock;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.function.Supplier;

@RequiredArgsConstructor
public final class AccountAccess {
    private final SessionRegistry sessions;
    private final HttpServletRequest request;
    private final ReentrantReadWriteLock access = new ReentrantReadWriteLock(true);

    Lock loginLock() {
        return access.readLock();
    }

    public <T> T changeAccount(Supplier<T> operation) {
        return withWriteLock(() -> {
            requireCurrentSession();
            return operation.get();
        });
    }

    public <T> T createAccount(Supplier<T> operation) {
        return withWriteLock(operation);
    }

    // Används även för kontolänkar där engångskoden ger behörighet utan inloggning.
    public <T> T withWriteLock(Supplier<T> operation) {
        Lock lock = access.writeLock();
        lock.lock();
        try {
            // Tjänstens transaktion och återkallelse hinner slutföras innan låset släpps.
            return operation.get();
        } finally {
            lock.unlock();
        }
    }

    private void requireCurrentSession() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        SessionInformation registration = currentRegistration();

        // Varje inloggning får en egen principal i minnet. equals jämför bara konto-id
        // och skulle även godkänna en ny inloggning på samma konto.
        if (authentication == null || !authentication.isAuthenticated()
                || !(authentication.getPrincipal() instanceof CustomUserPrincipal principal)
                || registration == null || registration.isExpired() || registration.getPrincipal() != principal) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
    }

    private SessionInformation currentRegistration() {
        String sessionId;
        try {
            HttpSession session = request.getSession(false);
            if (session == null) {
                return null;
            }
            sessionId = session.getId();
        } catch (IllegalStateException invalidated) {
            // En samtidig utloggning kan ha ogiltigförklarat sessionen.
            return null;
        }
        return sessions.getSessionInformation(sessionId);
    }
}
