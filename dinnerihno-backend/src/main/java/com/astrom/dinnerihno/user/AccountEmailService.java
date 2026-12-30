package com.astrom.dinnerihno.user;

import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;

@Service
@RequiredArgsConstructor
public class AccountEmailService {
    private final UserRepository users;
    private final UserService accounts;
    private final PasswordEncoder passwords;
    private final ApplicationEventPublisher events;

    public record Addresses(String email, String pendingEmail) {}

    @Transactional(readOnly = true)
    public Addresses addresses(Long id) {
        User user = active(id);
        return new Addresses(user.getEmail(), user.getPendingEmail());
    }

    @Transactional
    public void requestVerification(Long id, String address, String password) {
        User user = active(id);
        String email = AccountLink.address(address);
        requirePassword(user, password);
        if (email.equals(user.getEmail())) throw AccountLink.invalid();
        events.publishEvent(AccountLink.verification(user, email));
    }

    @Transactional
    public void verify(String token, String password) {
        User user = users.findByVerificationHash(AccountLink.hash(token))
                .orElseThrow(AccountLink::invalid);
        if (user.getPendingEmail() == null || expired(user.getVerificationExpiresAt())) {
            throw AccountLink.invalid();
        }
        // Bekräfta även kontot, så att ett mejl från en annans registrering inte räcker.
        requirePassword(user, password);
        if (users.existsByEmail(user.getPendingEmail())) throw AccountLink.invalid();
        user.setEmail(user.getPendingEmail());
        user.clearAccountLinks();
    }

    @Transactional
    public void requestReset(String email) {
        users.findByEmailAndActiveTrue(email)
                .ifPresent(user -> events.publishEvent(AccountLink.reset(user)));
    }

    @Transactional
    public void reset(String token, String password) {
        // Radlåset hålls tills länken förbrukats och det nya lösenordet sparats.
        User user = users.findByResetHashAndActiveTrue(AccountLink.hash(token))
                .orElseThrow(AccountLink::invalid);
        if (user.getEmail() == null || expired(user.getResetExpiresAt())) throw AccountLink.invalid();
        accounts.changePassword(user.getId(), password);
        events.publishEvent(new PasswordReset(user.getEmail()));
    }

    record PasswordReset(String email) {
        @Override public String toString() { return "PasswordReset"; }
    }

    private User active(Long id) {
        return users.findById(id).filter(User::isActive).orElseThrow(AccountLink::invalid);
    }

    private void requirePassword(User user, String password) {
        if (password == null || password.length() > 1024 || !passwords.matches(password, user.getPassword())) {
            throw AccountLink.invalid();
        }
    }

    private static boolean expired(Instant expiry) {
        return expiry == null || !expiry.isAfter(Instant.now());
    }
}
