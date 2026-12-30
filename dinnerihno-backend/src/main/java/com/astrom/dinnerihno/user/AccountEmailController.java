package com.astrom.dinnerihno.user;

import com.astrom.dinnerihno.security.AccountAccess;
import com.astrom.dinnerihno.security.CustomUserPrincipal;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class AccountEmailController {
    private final AccountAccess access;
    private final AccountEmailService email;
    private final AccountMailer mailer;
    private final EmailLimits limits;

    record Form(String email, String token, String password) {
        @Override public String toString() { return "EmailForm"; }
    }

    @GetMapping("/users/my-page/email")
    public AccountEmailService.Addresses addresses(@AuthenticationPrincipal CustomUserPrincipal account) {
        return email.addresses(account.getId());
    }

    @PostMapping("/users/my-page/email")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public void change(@AuthenticationPrincipal CustomUserPrincipal account, @RequestBody Form form) {
        mailer.requireConfigured();
        limit("profile:" + account.getId(), 6);
        access.changeAccount(() -> {
            email.requestVerification(account.getId(), form.email(), form.password());
            return null;
        });
    }

    @PostMapping("/auth/forgot-password")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public void forgot(@RequestBody Form form, HttpServletRequest request) {
        mailer.requireConfigured();
        String address = AccountLink.address(form.email());
        if (!limits.allow("request:" + request.getRemoteAddr(), 60)
                || !limits.allow("reset:" + address, 3)) return;

        // Även uppslaget sker i bakgrunden så att svarstiden inte avslöjar ett konto.
        mailer.enqueue(() -> access.withWriteLock(() -> {
            email.requestReset(address);
            return null;
        }));
    }

    @PostMapping("/auth/verify-email")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void verify(@RequestBody Form form, HttpServletRequest request) {
        limit("verify:" + request.getRemoteAddr(), 60);
        limit("attempt:" + AccountLink.hash(form.token()), 6);
        access.withWriteLock(() -> {
            email.verify(form.token(), form.password());
            return null;
        });
    }

    @PostMapping("/auth/reset-password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void reset(@RequestBody Form form, HttpServletRequest request) {
        limit("submit:" + request.getRemoteAddr(), 60);
        access.withWriteLock(() -> {
            email.reset(form.token(), form.password());
            return null;
        });
    }

    private void limit(String key, int count) {
        if (!limits.allow(key, count)) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
    }
}
