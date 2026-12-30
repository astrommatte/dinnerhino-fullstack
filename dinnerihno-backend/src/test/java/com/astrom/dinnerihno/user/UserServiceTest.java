package com.astrom.dinnerihno.user;

import com.astrom.dinnerihno.mapper.DtoMapper;
import com.astrom.dinnerihno.security.SessionService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.web.server.ResponseStatusException;

import java.util.Optional;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.AdditionalAnswers.returnsFirstArg;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class UserServiceTest {
    private static final Long USER_ID = 42L;
    private final UserRepository users = mock(UserRepository.class);
    private final SessionService sessions = mock(SessionService.class);
    private final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    private final UserService service = new UserService(users, new DtoMapper(), sessions,
            new BCryptPasswordEncoder(), events);

    @ParameterizedTest
    @ValueSource(strings = {"admin", "AdMiN", "member"})
    void registrationAlwaysCreatesAnInactiveRegularUser(String username) {
        CreateUserDTO request = profileUpdate();
        request.setUsername(username);
        request.setActive(true);
        when(users.save(any(User.class))).then(returnsFirstArg());

        UserDTO result = service.createUser(request);

        assertEquals(username, result.getUsername());
        assertEquals(UserRole.USER, result.getRole());
        assertFalse(result.isActive());
        verifyNoInteractions(sessions);
    }

    @ParameterizedTest
    @EnumSource(ProfileAction.class)
    void trimsOnlyOuterUsernameWhitespaceAndPreservesPassword(ProfileAction action) {
        existingUser(UserRole.USER, true);
        CreateUserDTO request = profileUpdate();
        request.setUsername(" \tMixed  Case\t ");
        request.setPassword(" Test-password ");
        when(users.save(any(User.class))).then(returnsFirstArg());

        UserDTO result = submit(action, request);

        assertEquals("Mixed  Case", result.getUsername());
        ArgumentCaptor<User> saved = ArgumentCaptor.forClass(User.class);
        verify(users).save(saved.capture());
        assertEquals("Mixed  Case", saved.getValue().getUsername());
        assertTrue(new BCryptPasswordEncoder().matches(" Test-password ", saved.getValue().getPassword()));
        if (action == ProfileAction.REGISTER) {
            verifyNoInteractions(sessions);
        } else {
            verifySingleRevocation();
        }
    }

    @ParameterizedTest
    @MethodSource("invalidUsernames")
    void rejectsBlankUsernameBeforeChangingAnyFields(ProfileAction action, String username) {
        assertRejectedBeforeMutation(action, username, HttpStatus.BAD_REQUEST);
    }

    private static Stream<Arguments> invalidUsernames() {
        return Stream.of(ProfileAction.values()).flatMap(action ->
                Stream.of(null, "", " \t ", "\u2003").map(username -> Arguments.of(action, username)));
    }

    @ParameterizedTest
    @EnumSource(ProfileAction.class)
    void rejectsUsernameTakenByAnotherAccountBeforeChangingAnyFields(ProfileAction action) {
        when(users.existsByUsernameIgnoreCase("TaKeN")).thenReturn(true);
        when(users.existsByUsernameIgnoreCaseAndIdNot("TaKeN", USER_ID)).thenReturn(true);

        assertRejectedBeforeMutation(action, " TaKeN ", HttpStatus.CONFLICT);

        if (action == ProfileAction.REGISTER) {
            verify(users).existsByUsernameIgnoreCase("TaKeN");
        } else {
            verify(users).existsByUsernameIgnoreCaseAndIdNot("TaKeN", USER_ID);
        }
    }

    @ParameterizedTest
    @EnumSource(value = ProfileAction.class, names = {"ADMIN_EDIT", "PERSONAL_EDIT"})
    void currentAccountCanKeepItsOwnUsernameWithDifferentCase(ProfileAction action) {
        User member = existingUser(UserRole.USER, true);
        CreateUserDTO request = profileUpdate();
        request.setUsername(" ExIsTiNg ");
        request.setPassword(null);
        when(users.existsByUsernameIgnoreCase("ExIsTiNg")).thenReturn(true);
        when(users.save(member)).thenReturn(member);

        UserDTO result = submit(action, request);

        assertEquals(USER_ID, result.getId());
        assertEquals("ExIsTiNg", result.getUsername());
        assertEquals("original-hash", member.getPassword());
        verify(users).save(member);
        verifySingleRevocation();
    }

    @ParameterizedTest
    @EnumSource(value = ProfileAction.class, names = {"ADMIN_EDIT", "PERSONAL_EDIT"})
    void usernameChangeAloneRevokesSessions(ProfileAction action) {
        User member = existingUser(UserRole.USER, true);
        CreateUserDTO request = profileUpdate();
        request.setPassword(null);
        when(users.save(member)).thenReturn(member);

        submit(action, request);

        assertEquals("renamed", member.getUsername());
        verifySingleRevocation();
    }

    @ParameterizedTest
    @EnumSource(value = ProfileAction.class, names = {"ADMIN_EDIT", "PERSONAL_EDIT"})
    void passwordChangeAloneRevokesSessions(ProfileAction action) {
        User member = existingUser(UserRole.USER, true);
        CreateUserDTO request = profileUpdate();
        request.setUsername("existing");
        when(users.save(member)).thenReturn(member);

        submit(action, request);

        assertTrue(new BCryptPasswordEncoder().matches(request.getPassword(), member.getPassword()));
        verifySingleRevocation();
    }

    @Test
    void dedicatedPasswordChangeRevokesSessions() {
        User member = existingUser(UserRole.USER, true);

        service.changePassword(USER_ID, "New-test-password");

        verify(users).save(member);
        assertTrue(new BCryptPasswordEncoder().matches("New-test-password", member.getPassword()));
        verifySingleRevocation();
    }

    @ParameterizedTest
    @EnumSource(value = ProfileAction.class, names = {"ADMIN_EDIT", "PERSONAL_EDIT"})
    void profileOnlyEditWithUnchangedNormalizedUsernameKeepsSessions(ProfileAction action) {
        User member = existingUser(UserRole.USER, true);
        CreateUserDTO request = profileUpdate();
        request.setUsername(" existing ");
        request.setPassword("  ");
        when(users.save(member)).thenReturn(member);

        submit(action, request);

        assertEquals("Updated", member.getFirstName());
        assertEquals("existing", member.getUsername());
        assertEquals("original-hash", member.getPassword());
        verifyNoInteractions(sessions);
    }

    @Test
    void cannotChangeAnotherAccountsProfileOrSessions() {
        User member = existingUser(UserRole.USER, true);

        assertThrows(AccessDeniedException.class, () -> service.updatePersonalUser(USER_ID, profileUpdate(), 84L));

        assertEquals("existing", member.getUsername());
        assertEquals("original-hash", member.getPassword());
        verify(users, never()).save(any(User.class));
        verifyNoInteractions(sessions);
    }

    @Test
    void fullUpdateRejectsAdminDeactivationBeforeChangingAnyFields() {
        User admin = existingUser(UserRole.ADMIN, true);
        CreateUserDTO request = profileUpdate();
        request.setActive(false);

        assertThrows(AccessDeniedException.class, () -> service.updateUser(USER_ID, request));

        assertEquals("Original", admin.getFirstName());
        assertEquals("Name", admin.getLastName());
        assertEquals("existing", admin.getUsername());
        assertEquals("original-hash", admin.getPassword());
        assertActiveAdmin(admin);
        verifyOnlyLookup();
    }

    @Test
    void statusUpdateRejectsAdminDeactivationBeforeMutation() {
        User admin = existingUser(UserRole.ADMIN, true);
        CreateUserDTO request = new CreateUserDTO();
        request.setActive(false);

        assertThrows(AccessDeniedException.class, () -> service.updateUserActive(USER_ID, request));

        assertActiveAdmin(admin);
        verifyOnlyLookup();
    }

    @Test
    void cannotDeleteExistingAdmin() {
        existingUser(UserRole.ADMIN, true);

        assertThrows(AccessDeniedException.class, () -> service.deleteUser(USER_ID));

        verifyOnlyLookup();
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(booleans = true)
    void adminProfileEditPreservesRoleAndActiveStatus(Boolean active) {
        User admin = existingUser(UserRole.ADMIN, true);
        CreateUserDTO request = profileUpdate();
        request.setPassword(null);
        request.setActive(active);
        when(users.save(admin)).thenReturn(admin);

        UserDTO result = service.updateUser(USER_ID, request);

        assertEquals("Updated", result.getFirstName());
        assertEquals("renamed", result.getUsername());
        assertEquals("original-hash", admin.getPassword());
        assertActiveAdmin(admin);
        verify(users).save(admin);
        verifySingleRevocation();
    }

    @Test
    void statusUpdateRequiresAnExplicitActiveValue() {
        CreateUserDTO request = new CreateUserDTO();

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.updateUserActive(USER_ID, request));

        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        verifyNoInteractions(users, sessions);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void canChangeStatusOfRegularUsers(boolean active) {
        User member = existingUser(UserRole.USER, !active);
        CreateUserDTO request = new CreateUserDTO();
        request.setActive(active);
        when(users.save(member)).thenReturn(member);

        UserDTO result = service.updateUserActive(USER_ID, request);

        assertEquals(active, result.isActive());
        assertEquals(UserRole.USER, result.getRole());
        verify(users).save(member);
        if (active) {
            verifyNoInteractions(sessions);
        } else {
            verifySingleRevocation();
        }
    }

    @ParameterizedTest
    @CsvSource({"true, false", "true, true", "false, true", "false, false"})
    void fullUpdateRevokesOnlyWhenGoingFromActiveToInactive(boolean initiallyActive, boolean active) {
        User member = existingUser(UserRole.USER, initiallyActive);
        CreateUserDTO request = profileUpdate();
        request.setUsername("existing");
        request.setPassword(null);
        request.setActive(active);
        when(users.save(member)).thenReturn(member);

        service.updateUser(USER_ID, request);

        assertEquals(active, member.isActive());
        if (initiallyActive && !active) {
            verifySingleRevocation();
        } else {
            verifyNoInteractions(sessions);
        }
    }

    @ParameterizedTest
    @MethodSource("invalidPasswords")
    void invalidNewPasswordCannotMutateAnyAccount(String password) {
        User member = existingUser(UserRole.USER, true);
        CreateUserDTO request = profileUpdate();
        request.setPassword(password);
        request.setActive(false);
        for (ProfileAction action : ProfileAction.values()) {
            // Tomt i ett frivilligt lösenordsfält betyder att nuvarande lösenord ska bevaras.
            if (action != ProfileAction.REGISTER && (password == null || password.replace('\u00A0', ' ').isBlank())) continue;
            ResponseStatusException failure = assertThrows(ResponseStatusException.class,
                    () -> submit(action, request));
            assertEquals(HttpStatus.BAD_REQUEST, failure.getStatusCode());
        }

        ResponseStatusException failure = assertThrows(ResponseStatusException.class,
                () -> service.changePassword(USER_ID, password));
        assertEquals(HttpStatus.BAD_REQUEST, failure.getStatusCode());
        assertEquals("Original", member.getFirstName());
        assertEquals("existing", member.getUsername());
        assertTrue(member.isActive());
        assertEquals("original-hash", member.getPassword());
        verify(users, never()).save(any(User.class));
        verifyNoInteractions(sessions, events);
    }

    private static Stream<String> invalidPasswords() {
        return Stream.of(null, "", " ".repeat(20), "\u00A0".repeat(15),
                "Abcdefgh!", "Abcdefgh🍎", "abcdefghi!", "Abcdefghi1", "Abcdefghi ", "Abcdefghi\u0301",
                "A!" + "a".repeat(71), "A!a" + "å".repeat(35), "Abcdefghi!" + '\ud800');
    }

    @ParameterizedTest
    @MethodSource("validPasswords")
    void acceptsNewPasswordsAtCharacterAndByteBoundariesWithoutTruncation(String password) {
        User member = existingUser(UserRole.USER, true);
        when(users.save(member)).thenReturn(member);
        service.changePassword(USER_ID, password);
        assertTrue(new BCryptPasswordEncoder().matches(password, member.getPassword()));
        verifySingleRevocation();
    }

    private static Stream<String> validPasswords() {
        return Stream.of("Åbcdefghi!", "Abcdefghi🍎", "ABCDEFGHI!",
                "A!" + "a".repeat(70), "A!" + "å".repeat(35), "Abcd" + "🍎".repeat(17));
    }

    @Test
    void optionalUnicodeWhitespaceLeavesThePasswordAndSessionsAlone() {
        User member = existingUser(UserRole.USER, true);
        when(users.save(member)).thenReturn(member);
        CreateUserDTO request = profileUpdate();
        request.setUsername("existing");
        request.setPassword("\u00A0\uFEFF ");
        service.updatePersonalUser(USER_ID, request, USER_ID);
        assertEquals("original-hash", member.getPassword());
        verifyNoInteractions(sessions);
    }

    @Test
    void canDeleteRegularUser() {
        User member = existingUser(UserRole.USER, true);

        service.deleteUser(USER_ID);

        verify(users).delete(member);
        verifyNoInteractions(events);
        verifySingleRevocation();
    }

    @ParameterizedTest
    @EnumSource(value = ProfileAction.class, names = {"ADMIN_EDIT", "PERSONAL_EDIT"})
    void failedProfileSaveDoesNotRevokeSessions(ProfileAction action) {
        User member = existingUser(UserRole.USER, true);
        when(users.save(member)).thenThrow(new IllegalStateException("save failed"));

        assertThrows(IllegalStateException.class, () -> submit(action, profileUpdate()));

        verify(users).save(member);
        verifyNoInteractions(sessions);
    }

    @Test
    void failedStatusChangeDoesNotRevokeSessions() {
        User member = existingUser(UserRole.USER, true);
        CreateUserDTO request = new CreateUserDTO();
        request.setActive(false);
        when(users.save(member)).thenThrow(new IllegalStateException("save failed"));

        assertThrows(IllegalStateException.class, () -> service.updateUserActive(USER_ID, request));

        verify(users).save(member);
        verifyNoInteractions(sessions);
    }

    @Test
    void failedPasswordChangeDoesNotRevokeSessions() {
        User member = existingUser(UserRole.USER, true);
        when(users.save(member)).thenThrow(new IllegalStateException("save failed"));

        assertThrows(IllegalStateException.class, () -> service.changePassword(USER_ID, "New-test-password"));

        verify(users).save(member);
        verifyNoInteractions(sessions);
    }

    @Test
    void failedDeletionDoesNotRevokeSessions() {
        User member = existingUser(UserRole.USER, true);
        doThrow(new IllegalStateException("delete failed")).when(users).delete(member);

        assertThrows(IllegalStateException.class, () -> service.deleteUser(USER_ID));

        verify(users).delete(member);
        verifyNoInteractions(sessions);
    }

    private enum ProfileAction { REGISTER, ADMIN_EDIT, PERSONAL_EDIT }

    private UserDTO submit(ProfileAction action, CreateUserDTO request) {
        return switch (action) {
            case REGISTER -> service.createUser(request);
            case ADMIN_EDIT -> service.updateUser(USER_ID, request);
            case PERSONAL_EDIT -> service.updatePersonalUser(USER_ID, request, USER_ID);
        };
    }

    private void assertRejectedBeforeMutation(ProfileAction action, String username, HttpStatus expected) {
        User member = existingUser(UserRole.USER, true);
        CreateUserDTO request = profileUpdate();
        request.setUsername(username);
        request.setActive(false);

        ResponseStatusException error = assertThrows(ResponseStatusException.class, () -> submit(action, request));

        assertEquals(expected, error.getStatusCode());
        assertEquals("Original", member.getFirstName());
        assertEquals("Name", member.getLastName());
        assertEquals("existing", member.getUsername());
        assertEquals("original-hash", member.getPassword());
        assertTrue(member.isActive());
        assertEquals(UserRole.USER, member.getRole());
        verify(users, never()).save(any(User.class));
        verifyNoInteractions(sessions);
    }

    private User existingUser(UserRole role, boolean active) {
        User user = new User();
        user.setId(USER_ID);
        user.setFirstName("Original");
        user.setLastName("Name");
        user.setUsername("existing");
        user.setPassword("original-hash");
        user.setRole(role);
        user.setActive(active);
        when(users.findById(USER_ID)).thenReturn(Optional.of(user));
        return user;
    }

    private CreateUserDTO profileUpdate() {
        CreateUserDTO request = new CreateUserDTO();
        request.setFirstName("Updated");
        request.setLastName("Profile");
        request.setUsername("renamed");
        request.setEmail("new@example.org");
        request.setPassword("Registration-password");
        return request;
    }

    private void assertActiveAdmin(User user) {
        assertEquals(USER_ID, user.getId());
        assertEquals(UserRole.ADMIN, user.getRole());
        assertTrue(user.isActive());
    }

    private void verifyOnlyLookup() {
        verify(users).findById(USER_ID);
        verifyNoMoreInteractions(users);
        verifyNoInteractions(sessions);
    }

    private void verifySingleRevocation() {
        verify(sessions).revokeAfterCommit(USER_ID);
        verifyNoMoreInteractions(sessions);
    }
}
