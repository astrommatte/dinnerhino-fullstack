package com.astrom.dinnerihno.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpMethod;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.WebUtils;

import java.io.IOException;

// Samma lås följer sessionen även när Spring byter sessions-ID vid inloggning.
final class AccountSessionFilter extends OncePerRequestFilter {
    static final RequestMatcher LOGIN = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/auth/login");
    private static final RequestMatcher LOGOUT = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.POST, "/api/auth/logout");
    private static final RequestMatcher CSRF = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.GET, "/api/auth/csrf");

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        // Token och konto-id ska läsas tillsammans utan ett mellanliggande sessionsbyte.
        return !LOGIN.matches(request) && !LOGOUT.matches(request) && !CSRF.matches(request);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Object mutex;
        try {
            mutex = WebUtils.getSessionMutex(request.getSession());
        } catch (IllegalStateException invalidated) {
            // En samtidig utloggning hann ogiltigförklara sessionen.
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            return;
        }

        // CSRF-kontroll, registrering och sparande av identitet måste ske i samma ordning.
        synchronized (mutex) {
            chain.doFilter(request, response);
        }
    }
}
