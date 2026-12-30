package com.astrom.dinnerihno.user;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.web.server.ResponseStatusException;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class AccountMailerTest {
    private final HttpClient client = mock(HttpClient.class);
    private final ObjectMapper json = new ObjectMapper();

    @ParameterizedTest
    @ValueSource(strings = {"", "http://example.org", "https://example.org/path", "https://fake@example.org"})
    void rejectsMissingOrUnsafeOrigin(String origin) {
        AccountMailer mailer = mailer(origin);
        assertThrows(ResponseStatusException.class, mailer::requireConfigured);
        mailer.deliver(AccountLink.reset(User.builder().email("test@example.org").build()));
        mailer.stop();
        verifyNoInteractions(client);
    }

    @Test
    void aFourthVerificationIsRejectedBeforeCommitWithoutBlockingReset() {
        AccountMailer mailer = mailer("https://app.example.org");
        User user = User.builder().email("member@example.org").build();
        AccountLink link = AccountLink.verification(user, user.getEmail());
        for (int i = 0; i < 3; i++) mailer.reserveVerification(link);
        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> mailer.reserveVerification(link));
        assertEquals(429, error.getStatusCode().value());
        mailer.reserveVerification(AccountLink.reset(user));
        mailer.stop();
        verifyNoInteractions(client);
    }

    @Test
    void sendsOnlyTheTrustedFragmentLinkToTheVerifiedAddress() throws Exception {
        AccountMailer mailer = mailer("https://app.example.org");
        User user = User.builder().email("member@example.org").pendingEmail("pending@example.org").build();
        AccountLink link = AccountLink.reset(user);
        HttpResponse<Void> response = mock();
        when(response.statusCode()).thenReturn(200);
        when(client.send(any(), org.mockito.ArgumentMatchers.<HttpResponse.BodyHandler<Void>>any()))
                .thenReturn(response);
        try {
            mailer.deliver(link);
            ArgumentCaptor<HttpRequest> captor = ArgumentCaptor.forClass(HttpRequest.class);
            verify(client, timeout(3000)).send(captor.capture(), any());
            HttpRequest request = captor.getValue();
            assertEquals("https://api.resend.com/emails", request.uri().toString());
            assertEquals("Bearer test-key", request.headers().firstValue("Authorization").orElseThrow());
            var body = new java.io.ByteArrayOutputStream();
            var subscriber = new java.util.concurrent.Flow.Subscriber<java.nio.ByteBuffer>() {
                public void onSubscribe(java.util.concurrent.Flow.Subscription subscription) {
                    subscription.request(Long.MAX_VALUE);
                }
                public void onNext(java.nio.ByteBuffer chunk) {
                    while (chunk.hasRemaining()) body.write(chunk.get());
                }
                public void onError(Throwable error) { fail(error); }
                public void onComplete() {}
            };
            request.bodyPublisher().orElseThrow().subscribe(subscriber);
            var message = json.readTree(body.toByteArray());
            assertEquals("member@example.org", message.get("to").get(0).asText());
            assertTrue(message.get("text").asText().contains(
                    "https://app.example.org/account-link#reset=" + link.token()));
            assertFalse(message.toString().contains("pending@example.org"));
        } finally {
            mailer.stop();
        }
    }

    private AccountMailer mailer(String origin) {
        return new AccountMailer(json, new EmailLimits(), "test-key", "sender@example.org", origin, client);
    }
}
