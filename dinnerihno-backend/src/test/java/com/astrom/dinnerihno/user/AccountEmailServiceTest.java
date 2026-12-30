package com.astrom.dinnerihno.user;

import com.astrom.dinnerihno.mapper.DtoMapper;
import com.astrom.dinnerihno.security.SessionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class AccountEmailServiceTest {
    private static final String PASSWORD = "test-password-123";
    private static final String NEW_PASSWORD = "Åbcdefghi!";
    private final UserRepository users = mock(UserRepository.class);
    private final SessionService sessions = mock(SessionService.class);
    private final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(4);
    private final UserService accounts = new UserService(users, new DtoMapper(), sessions, encoder, events);
    private final AccountEmailService service = new AccountEmailService(users, accounts, encoder, events);
    private final User member = User.builder().id(42L).active(true).username("test")
            .email("old@example.org").password(encoder.encode(PASSWORD)).build();

    @BeforeEach
    void setUp() {
        when(users.findById(42L)).thenReturn(Optional.of(member));
        when(users.save(any())).thenAnswer(call -> call.getArgument(0));
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"plain", "no@domain", "a..b@example.org", "a@example.org\r\nBcc: other@example.org"})
    void registrationRequiresOneValidAddress(String email) {
        CreateUserDTO request = registration(email);
        assertThrows(ResponseStatusException.class, () -> accounts.createUser(request));
        verify(users, never()).save(any());
        verifyNoInteractions(events);
    }

    @Test
    void registrationOnlyCreatesAPendingAddressAndVerificationDoesNotActivateTheUser() {
        accounts.createUser(registration("  A+tag@Example.ORG "));
        var saved = ArgumentCaptor.forClass(User.class);
        verify(users).save(saved.capture());
        User user = saved.getValue();
        AccountLink link = event();
        assertNull(user.getEmail());
        assertEquals("a+tag@example.org", user.getPendingEmail());
        assertEquals(AccountLink.hash(link.token()), user.getVerificationHash());
        assertFalse(link.toString().contains(link.token()));
        when(users.findByVerificationHash(user.getVerificationHash())).thenReturn(Optional.of(user));
        service.verify(link.token(), NEW_PASSWORD);
        assertEquals(link.address(), user.getEmail());
        assertNull(user.getPendingEmail());
        assertNull(user.getVerificationHash());
        assertFalse(user.isActive());
        assertThrows(ResponseStatusException.class, () -> service.verify(link.token(), NEW_PASSWORD));
    }

    @Test
    void changingEmailRequiresPasswordAndKeepsOldAddressUntilProof() {
        assertThrows(ResponseStatusException.class,
                () -> service.requestVerification(42L, "new@example.org", "wrong"));
        verifyNoInteractions(events);
        AccountLink.reset(member);
        service.requestVerification(42L, "new@example.org", PASSWORD);
        AccountLink link = event();
        when(users.findByVerificationHash(member.getVerificationHash())).thenReturn(Optional.of(member));
        assertThrows(ResponseStatusException.class, () -> service.verify(link.token(), "wrong"));
        when(users.existsByEmail("new@example.org")).thenReturn(true, false);
        assertThrows(ResponseStatusException.class, () -> service.verify(link.token(), PASSWORD));
        assertEquals("old@example.org", member.getEmail());
        assertNotNull(member.getResetHash());
        service.verify(link.token(), PASSWORD);
        assertEquals("new@example.org", member.getEmail());
        assertNull(member.getResetHash());
    }

    @Test
    void expiredOrIncorrectLinksDoNotChangeTheAccount() {
        AccountLink reset = AccountLink.reset(member);
        AccountLink verification = AccountLink.verification(member, "new@example.org");
        when(users.findByVerificationHash(member.getVerificationHash())).thenReturn(Optional.of(member));
        when(users.findByResetHashAndActiveTrue(member.getResetHash())).thenReturn(Optional.of(member));
        assertThrows(ResponseStatusException.class, () -> service.reset(verification.token(), NEW_PASSWORD));
        assertThrows(ResponseStatusException.class, () -> service.verify(reset.token(), PASSWORD));
        member.setResetExpiresAt(Instant.EPOCH);
        member.setVerificationExpiresAt(Instant.EPOCH);
        assertThrows(ResponseStatusException.class, () -> service.reset(reset.token(), NEW_PASSWORD));
        assertThrows(ResponseStatusException.class, () -> service.verify(verification.token(), PASSWORD));
        verify(users, never()).save(any());
        verifyNoInteractions(events, sessions);
    }

    @Test
    void resetUsesExistingPolicyAndRevokesSessionsAndAllLinksOnce() {
        when(users.findByEmailAndActiveTrue(member.getEmail())).thenReturn(Optional.of(member));
        service.requestReset("unknown@example.org");
        verifyNoInteractions(events);
        Instant start = Instant.now();
        service.requestReset(member.getEmail());
        AccountLink link = event();
        assertEquals("reset", link.purpose());
        assertEquals(AccountLink.hash(link.token()), member.getResetHash());
        assertTrue(member.getResetExpiresAt().isAfter(start.plusSeconds(899)));
        assertFalse(member.getResetExpiresAt().isAfter(Instant.now().plusSeconds(900)));
        when(users.findByResetHashAndActiveTrue(member.getResetHash())).thenReturn(Optional.of(member));
        AccountLink.verification(member, "pending@example.org");
        for (String invalid : new String[]{"short", "abcdefghi!", "Abcdefghij"}) {
            assertThrows(ResponseStatusException.class, () -> service.reset(link.token(), invalid));
            assertEquals(AccountLink.hash(link.token()), member.getResetHash());
            assertTrue(encoder.matches(PASSWORD, member.getPassword()));
        }
        verify(users, never()).save(any());
        verifyNoInteractions(sessions);
        service.reset(link.token(), NEW_PASSWORD);
        assertTrue(encoder.matches(NEW_PASSWORD, member.getPassword()));
        assertNull(member.getVerificationHash());
        assertNull(member.getResetHash());
        assertNull(member.getResetExpiresAt());
        assertThrows(ResponseStatusException.class, () -> service.reset(link.token(), NEW_PASSWORD));
        verify(sessions).revokeAfterCommit(42L);
        verify(events).publishEvent(new AccountEmailService.PasswordReset(member.getEmail()));
    }

    @Test
    void passwordChangesOutsideRecoveryAlsoInvalidateLinks() {
        AccountLink.reset(member);
        AccountLink.verification(member, "pending@example.org");
        accounts.changePassword(42L, NEW_PASSWORD);
        assertNull(member.getResetHash());
        assertNull(member.getVerificationHash());
    }

    @Test
    void limitsAreIndependentAndExpire() {
        Clock clock = mock(Clock.class);
        when(clock.millis()).thenReturn(0L);
        EmailLimits limits = new EmailLimits(clock);
        assertTrue(limits.allow("first", 1));
        assertFalse(limits.allow("first", 1));
        assertTrue(limits.allow("second", 1));
        when(clock.millis()).thenReturn(900_000L);
        assertTrue(limits.allow("first", 1));
    }

    private CreateUserDTO registration(String email) {
        CreateUserDTO dto = new CreateUserDTO();
        dto.setUsername("account");
        dto.setPassword(NEW_PASSWORD);
        dto.setEmail(email);
        return dto;
    }

    private AccountLink event() {
        var link = ArgumentCaptor.forClass(AccountLink.class);
        verify(events).publishEvent(link.capture());
        return link.getValue();
    }
}
