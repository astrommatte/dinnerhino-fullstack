package com.astrom.dinnerihno.security;

import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserRepository;
import com.astrom.dinnerihno.user.UserRole;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CustomUserDetailsServiceTest {
    private final UserRepository users = mock(UserRepository.class);
    private final CustomUserDetailsService service = new CustomUserDetailsService(users);

    @ParameterizedTest
    @CsvSource({"USER, true", "USER, false", "ADMIN, true", "ADMIN, false"})
    void returnsAccountStatusWithoutChangingIdentityPasswordOrRole(UserRole role, boolean active) {
        String hash = new BCryptPasswordEncoder().encode("test-password");
        User user = new User();
        user.setId(42L);
        user.setUsername("Member");
        user.setPassword(hash);
        user.setActive(active);
        user.setRole(role);
        when(users.findByUsernameIgnoreCase("member")).thenReturn(Optional.of(user));

        CustomUserPrincipal details = assertInstanceOf(
                CustomUserPrincipal.class, service.loadUserByUsername("member"));

        assertEquals(42L, details.getId());
        assertEquals("Member", details.getUsername());
        assertEquals(active, details.isEnabled());
        assertEquals(hash, details.getPassword());
        assertEquals(Set.of(new SimpleGrantedAuthority("ROLE_" + role.name())), Set.copyOf(details.getAuthorities()));
        assertTrue(details.isAccountNonLocked());
        assertTrue(details.isAccountNonExpired());
        assertTrue(details.isCredentialsNonExpired());

        details.eraseCredentials();
        assertNull(details.getPassword());
        assertEquals(hash, user.getPassword());
    }

    @Test
    void sessionIdentityDependsOnlyOnAccountId() {
        CustomUserPrincipal first = principal(1234L, "member");
        CustomUserPrincipal renamed = principal(1234L, "renamed");
        CustomUserPrincipal differentAccount = principal(5678L, "member");
        int originalHash = first.hashCode();

        first.eraseCredentials();

        assertEquals(first, renamed);
        assertEquals(originalHash, first.hashCode());
        assertEquals(first.hashCode(), renamed.hashCode());
        assertNotEquals(first, differentAccount);
    }

    private CustomUserPrincipal principal(Long id, String username) {
        User user = new User();
        user.setId(id);
        user.setUsername(username);
        user.setPassword("test-hash");
        user.setActive(true);
        user.setRole(UserRole.USER);
        return new CustomUserPrincipal(user);
    }
}
