package com.astrom.dinnerihno.security;

import lombok.RequiredArgsConstructor;
import org.springframework.security.core.session.SessionInformation;
import org.springframework.security.core.session.SessionRegistry;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@RequiredArgsConstructor
public class SessionService {
    private final SessionRegistry sessions;

    public void revokeAfterCommit(Long userId) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                revokeSessions(userId);
            }
        });
    }

    private void revokeSessions(Long userId) {
        for (Object principal : sessions.getAllPrincipals()) {
            if (principal instanceof CustomUserPrincipal account && account.getId().equals(userId)) {
                sessions.getAllSessions(account, false).forEach(SessionInformation::expireNow);
            }
        }
    }
}
