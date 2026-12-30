package com.astrom.dinnerihno.user;

import com.astrom.dinnerihno.recipe.Recipe;
import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import lombok.ToString;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "users")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class User {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @NotNull
    @NotBlank
    private String firstName;

    @NotNull
    @NotBlank
    private String lastName;

    @NotNull
    @NotBlank
    @Column(unique = true)
    private String username;

    @NotNull
    @NotBlank
    @JsonIgnore
    @ToString.Exclude
    private String password;

    // Bara verifierade adresser får användas för återställning.
    @JsonIgnore
    @ToString.Exclude
    @Column(unique = true, length = 254)
    private String email;

    @JsonIgnore
    @ToString.Exclude
    @Column(length = 254)
    private String pendingEmail;

    @JsonIgnore
    @ToString.Exclude
    @Column(unique = true, length = 64)
    private String verificationHash;

    @JsonIgnore
    private Instant verificationExpiresAt;

    @JsonIgnore
    @ToString.Exclude
    @Column(unique = true, length = 64)
    private String resetHash;

    @JsonIgnore
    private Instant resetExpiresAt;

    void clearAccountLinks() {
        pendingEmail = null;
        verificationHash = null;
        verificationExpiresAt = null;
        resetHash = null;
        resetExpiresAt = null;
    }

    @Column(name = "is_active")
    private boolean active;

    @Enumerated(EnumType.STRING)
    private UserRole role;

    @OneToMany(mappedBy = "createdBy", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<Recipe> recipes = new ArrayList<>();
}

