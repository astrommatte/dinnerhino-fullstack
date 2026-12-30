package com.astrom.dinnerihno.user;

import com.astrom.dinnerihno.image.AccountImageCleanup;
import com.astrom.dinnerihno.image.Image;
import com.astrom.dinnerihno.mapper.DtoMapper;
import com.astrom.dinnerihno.recipe.Recipe;
import com.astrom.dinnerihno.security.CustomUserPrincipal;
import com.astrom.dinnerihno.security.SessionService;
import jakarta.transaction.Transactional;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Objects;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class UserService {
    private static final Pattern UPPERCASE_LETTER = Pattern.compile("\\p{Lu}");
    private static final Pattern SPECIAL_CHARACTER = Pattern.compile("[\\p{P}\\p{S}]");

    private final UserRepository userRepository;
    private final DtoMapper dtoMapper;
    private final SessionService sessionService;
    private final PasswordEncoder passwordEncoder;
    private final ApplicationEventPublisher events;

    private static boolean blankPassword(String password) {
        return password == null || password.codePoints()
                .allMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c) || c == 0xfeff);
    }

    private String encodeNewPassword(String password) {
        // BCrypt begränsar indatan i byte. Bevara blanksteg och avvisa i stället för att kapa.
        if (password == null || password.length() > 72
                || password.codePointCount(0, password.length()) < 10
                || !UPPERCASE_LETTER.matcher(password).find()
                || !SPECIAL_CHARACTER.matcher(password).find()
                || !StandardCharsets.UTF_8.newEncoder().canEncode(password)
                || password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid password");
        }
        return passwordEncoder.encode(password);
    }

    @Transactional
    public UserDTO createUser(CreateUserDTO dto) {
        String validatedUsername = validateUsername(dto.getUsername(), null);
        User user = new User();
        user.setFirstName(dto.getFirstName());
        user.setLastName(dto.getLastName());
        user.setUsername(validatedUsername);
        String email = AccountLink.address(dto.getEmail());
        user.setPassword(encodeNewPassword(dto.getPassword()));
        user.setActive(false);
        user.setRole(UserRole.USER);

        AccountLink link = AccountLink.verification(user, email);
        User saved = userRepository.save(user);
        events.publishEvent(link);
        return dtoMapper.toUserDto(saved);
    }

    public List<UserDTO> getAllUsers() {
        List<User> users = userRepository.findAll();

        return users.stream()
                .map(dtoMapper::toUserDto)
                .toList();
    }

    @Transactional
    public UserDTO updateUser(Long id, CreateUserDTO dto) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new RuntimeException("User not found"));

        validateActiveStatus(user, dto.getActive());
        return updateProfile(user, dto, dto.getActive());
    }

    private UserDTO updateProfile(User user, CreateUserDTO dto, Boolean requestedActive) {
        String validatedUsername = validateUsername(dto.getUsername(), user.getId());
        boolean usernameChanged = !validatedUsername.equals(user.getUsername());
        boolean passwordChanged = !blankPassword(dto.getPassword());
        String newHash = passwordChanged ? encodeNewPassword(dto.getPassword()) : null;
        boolean deactivated = user.isActive() && Boolean.FALSE.equals(requestedActive);

        if (requestedActive != null) {
            user.setActive(requestedActive);
        }
        user.setFirstName(dto.getFirstName());
        user.setLastName(dto.getLastName());
        user.setUsername(validatedUsername);
        if (passwordChanged) {
            user.setPassword(newHash);
        }

        User saved = saveChanges(user, usernameChanged || passwordChanged || deactivated);
        return dtoMapper.toUserDto(saved);
    }

    @Transactional
    public UserDTO updateUserActive(Long id, CreateUserDTO dto) {
        if (dto.getActive() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Active status is required");
        }

        User user = userRepository.findById(id)
                .orElseThrow(() -> new RuntimeException("User not found"));

        validateActiveStatus(user, dto.getActive());
        boolean deactivated = user.isActive() && !dto.getActive();
        user.setActive(dto.getActive());

        User saved = saveChanges(user, deactivated);
        return dtoMapper.toUserDto(saved);
    }

    private User saveChanges(User user, boolean revokeSessions) {
        if (revokeSessions) {
            user.clearAccountLinks();
        }
        User saved = userRepository.save(user);
        if (revokeSessions) {
            sessionService.revokeAfterCommit(user.getId());
        }
        return saved;
    }

    private void validateActiveStatus(User user, Boolean active) {
        if (Boolean.FALSE.equals(active) && user.getRole() == UserRole.ADMIN) {
            throw new AccessDeniedException("Administrator accounts cannot be deactivated");
        }
    }

    private String validateUsername(String username, Long excludedUserId) {
        String normalized = username == null ? "" : username.trim();
        if (normalized.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Username is required");
        }

        boolean taken = excludedUserId == null
                ? userRepository.existsByUsernameIgnoreCase(normalized)
                : userRepository.existsByUsernameIgnoreCaseAndIdNot(normalized, excludedUserId);
        if (taken) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Username is already taken");
        }
        return normalized;
    }

    @Transactional
    public void deleteUser(Long id) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new RuntimeException("User not found"));
        if (user.getRole() == UserRole.ADMIN) {
            throw new AccessDeniedException("Administrator accounts cannot be deleted");
        }
        // Hämta endast bildreferenser som tillhör kontot innan recepten kaskadraderas.
        List<String> imageIds = user.getRecipes().stream()
                .filter(recipe -> recipe.getCreatedBy() != null && id.equals(recipe.getCreatedBy().getId()))
                .map(Recipe::getImage)
                .filter(Objects::nonNull)
                .map(Image::getPublicId)
                .filter(publicId -> publicId != null && !publicId.isBlank())
                .distinct()
                .toList();
        userRepository.delete(user);
        sessionService.revokeAfterCommit(id);
        if (!imageIds.isEmpty()) {
            events.publishEvent(new AccountImageCleanup.AccountDeleted(imageIds));
        }
    }

    @Transactional
    public void changePassword(Long userId, String newPassword) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new RuntimeException("User not found"));

        user.setPassword(encodeNewPassword(newPassword));
        saveChanges(user, true);
    }

    //Till "mina sidor" för användaren som är inloggad.
    public UserDTO getUser(Long userId) {
        return dtoMapper.toUserDto(getActiveUser(userId));
    }

    //Till "mina sidor" för användaren som är inloggad.
    @Transactional
    public UserDTO updatePersonalUser(Long userId, CreateUserDTO dto, Long currentUserId) {
        if (currentUserId == null || !currentUserId.equals(userId)) {
            throw new AccessDeniedException("You can only update your own user");
        }

        return updateProfile(getActiveUser(currentUserId), dto, null);
    }

    public User getCurrentUser() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !authentication.isAuthenticated()
                || !(authentication.getPrincipal() instanceof CustomUserPrincipal principal)
                || principal.getId() == null) {
            throw new AccessDeniedException("An authenticated user is required");
        }
        return getActiveUser(principal.getId());
    }

    private User getActiveUser(Long userId) {
        return userRepository.findById(userId)
                .filter(User::isActive)
                .orElseThrow(() -> new AccessDeniedException("An active account is required"));
    }
}

