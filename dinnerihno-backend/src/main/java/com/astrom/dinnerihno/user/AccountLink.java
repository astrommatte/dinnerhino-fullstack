package com.astrom.dinnerihno.user;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;
import java.util.regex.Pattern;

// Händelsen innehåller engångslänken endast fram till utskicket. Spara bara dess hash.
record AccountLink(String address, String purpose, String token) {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Pattern EMAIL = Pattern.compile(
            "[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*"
                    + "@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}");

    static String address(String input) {
        if (input == null || input.length() > 320 || input.chars().anyMatch(Character::isISOControl)) {
            throw invalid();
        }
        String email = input.strip().toLowerCase(Locale.ROOT);
        if (email.length() > 254 || email.indexOf('@') > 64 || !EMAIL.matcher(email).matches()) {
            throw invalid();
        }
        return email;
    }

    static AccountLink verification(User user, String email) {
        AccountLink link = new AccountLink(email, "verify", generate());
        user.setPendingEmail(email);
        user.setVerificationHash(hash(link.token));
        user.setVerificationExpiresAt(Instant.now().plus(24, ChronoUnit.HOURS));
        return link;
    }

    static AccountLink reset(User user) {
        AccountLink link = new AccountLink(user.getEmail(), "reset", generate());
        user.setResetHash(hash(link.token));
        user.setResetExpiresAt(Instant.now().plus(15, ChronoUnit.MINUTES));
        return link;
    }

    private static String generate() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String hash(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")) throw invalid();
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.US_ASCII)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST);
    }

    @Override
    public String toString() {
        return "AccountLink[" + purpose + "]";
    }
}
