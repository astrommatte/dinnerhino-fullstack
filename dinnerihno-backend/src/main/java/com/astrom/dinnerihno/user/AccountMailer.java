package com.astrom.dinnerihno.user;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

@Component
class AccountMailer {
    private static final Logger LOG = LoggerFactory.getLogger(AccountMailer.class);
    private final ThreadPoolExecutor queue = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(64));
    private final HttpClient client;
    private final ObjectMapper json;
    private final EmailLimits limits;
    private final String key;
    private final String sender;
    private final String origin;

    @Autowired
    AccountMailer(ObjectMapper json, EmailLimits limits, @Value("${RESEND_API_KEY:}") String key,
                  @Value("${ACCOUNT_MAIL_FROM:}") String sender,
                  @Value("${ACCOUNT_PUBLIC_ORIGIN:}") String origin) {
        this(json, limits, key, sender, origin, HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5)).build());
    }

    AccountMailer(ObjectMapper json, EmailLimits limits, String key, String sender,
                  String origin, HttpClient client) {
        this.json = json;
        this.limits = limits;
        this.key = key;
        this.sender = sender;
        this.origin = origin;
        this.client = client;
    }

    private boolean configured() {
        if (key.isBlank() || sender.isBlank() || origin.isBlank()) return false;
        // Använd en fast betrodd webbplats, aldrig Host eller en adress ur anropet.
        try {
            URI uri = URI.create(origin);
            return uri.getHost() != null && uri.getUserInfo() == null
                    && origin.equals("https://" + uri.getRawAuthority());
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    void requireConfigured() {
        if (!configured()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
    }

    void enqueue(Runnable task) {
        try {
            queue.execute(() -> {
                try {
                    task.run();
                } catch (RuntimeException failure) {
                    LOG.warn("Kunde inte behandla kontomejl.");
                }
            });
        } catch (RejectedExecutionException full) {
            LOG.warn("Kön för kontomejl är full.");
        }
    }

    // Stoppa nya verifieringsförsök innan de kan ersätta en redan utskickad länk.
    @EventListener
    void reserveVerification(AccountLink link) {
        if (configured() && "verify".equals(link.purpose()) && !limits.allow("mail:" + link.address(), 3)) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
        }
    }

    @TransactionalEventListener
    void deliver(AccountLink link) {
        if (!configured()) return;
        boolean reset = "reset".equals(link.purpose());
        String subject = reset ? "Återställ ditt lösenord" : "Verifiera din e-postadress";
        String message = reset ? "Välj ett nytt lösenord inom 15 minuter."
                : "Bekräfta din e-postadress inom 24 timmar med ditt lösenord för Dinnerhino.";
        // Fragmentet skickas inte till webbservern eller vidare i Referer.
        String url = origin + "/account-link#" + link.purpose() + "=" + link.token();
        enqueue(() -> send(link.address(), subject, message + "\n\n" + url
                + "\n\nIgnorera mejlet om du inte har begärt det."));
    }

    @TransactionalEventListener
    void notifyReset(AccountEmailService.PasswordReset reset) {
        if (configured()) {
            enqueue(() -> send(reset.email(), "Ditt lösenord har ändrats",
                    "Lösenordet för ditt Dinnerhino-konto har återställts. "
                            + "Kontakta administratören direkt om det inte var du."));
        }
    }

    private void send(String to, String subject, String text) {
        try {
            String body = json.writeValueAsString(Map.of("from", sender, "to", List.of(to),
                    "subject", subject + " – Dinnerhino", "text", text));
            HttpRequest request = HttpRequest.newBuilder(URI.create("https://api.resend.com/emails"))
                    .timeout(Duration.ofSeconds(10))
                    .header("Authorization", "Bearer " + key)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body)).build();
            int status = client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status / 100 != 2) LOG.warn("Kontomejl misslyckades, HTTP-status {}", status);
        } catch (IOException failure) {
            LOG.warn("Kunde inte skicka kontomejl.");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    @PreDestroy
    void stop() {
        queue.shutdownNow();
    }
}
