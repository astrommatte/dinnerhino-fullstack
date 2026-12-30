package com.astrom.dinnerihno.user;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.stereotype.Repository;

import java.util.Optional;
@Repository
public interface UserRepository extends JpaRepository<User, Long> {
    Optional<User> findByUsernameIgnoreCase(String username);

    boolean existsByEmail(String email);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<User> findByEmailAndActiveTrue(String email);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<User> findByVerificationHash(String verificationHash);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<User> findByResetHashAndActiveTrue(String resetHash);

    boolean existsByUsernameIgnoreCase(String username);

    boolean existsByUsernameIgnoreCaseAndIdNot(String username, Long id);
}