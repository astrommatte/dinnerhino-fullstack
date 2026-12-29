package com.astrom.dinnerihno.security;

import com.astrom.dinnerihno.user.User;
import lombok.EqualsAndHashCode;
import lombok.Getter;
import org.springframework.security.core.CredentialsContainer;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;

import java.util.List;
import java.util.Objects;

@Getter
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public final class CustomUserPrincipal implements UserDetails, CredentialsContainer {
    @EqualsAndHashCode.Include
    private final Long id;
    private final String username;
    private final boolean enabled;
    private final List<GrantedAuthority> authorities;
    private String password;

    public CustomUserPrincipal(User user) {
        this.id = Objects.requireNonNull(user.getId());
        this.username = user.getUsername();
        this.enabled = user.isActive();
        this.authorities = List.of(new SimpleGrantedAuthority("ROLE_" + user.getRole().name()));
        this.password = user.getPassword();
    }

    @Override
    public void eraseCredentials() {
        password = null;
    }
}
