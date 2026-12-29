package com.astrom.dinnerihno.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.concurrent.locks.Lock;

@RequiredArgsConstructor
final class LoginLockFilter extends OncePerRequestFilter {
    private final Lock loginLock;

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !AccountSessionFilter.LOGIN.matches(request);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        // Läs hela formuläret innan inloggningen kan få kontoändringar att vänta.
        request.getParameterMap();
        loginLock.lock();
        try {
            chain.doFilter(request, response);
        } finally {
            loginLock.unlock();
        }
    }
}
