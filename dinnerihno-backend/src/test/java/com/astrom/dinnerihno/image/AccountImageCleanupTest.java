package com.astrom.dinnerihno.image;

import com.astrom.dinnerihno.mapper.DtoMapper;
import com.astrom.dinnerihno.recipe.Recipe;
import com.astrom.dinnerihno.security.SessionService;
import com.astrom.dinnerihno.security.TestTransactionManager;
import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserRepository;
import com.astrom.dinnerihno.user.UserRole;
import com.astrom.dinnerihno.user.UserService;
import com.cloudinary.Cloudinary;
import com.cloudinary.Uploader;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.core.task.TaskExecutor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

@SpringJUnitConfig(AccountImageCleanupTest.Config.class)
class AccountImageCleanupTest {
    @Configuration(proxyBeanMethods = false)
    @EnableTransactionManagement
    @Import({AccountImageCleanup.class, UserService.class, DtoMapper.class, TestTransactionManager.class})
    static class Config {}

    @Autowired private UserService service;
    @Autowired private TestTransactionManager transactions;
    @Autowired private ApplicationEventPublisher events;
    @MockitoBean private UserRepository users;
    @MockitoBean private SessionService sessions;
    @MockitoBean private PasswordEncoder encoder;
    @MockitoBean private Cloudinary cloudinary;
    @MockitoBean(name = "applicationTaskExecutor") private TaskExecutor executor;

    @Test
    void queuesOnlyStoredImageIdsOwnedByTheDeletedAccount() throws IOException {
        User user = member();
        user.setRecipes(List.of(recipe(user, "dish"), recipe(user, "dish"), recipe(user, null),
                recipe(user, " "), recipe(new User(), "other"), new Recipe()));
        service.deleteUser(42L);
        verify(users).delete(user);
        verify(sessions).revokeAfterCommit(42L);
        var task = ArgumentCaptor.forClass(Runnable.class);
        verify(executor).execute(task.capture());
        verifyNoInteractions(cloudinary);

        Uploader uploader = mock(Uploader.class);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.destroy(eq("dish"), anyMap())).thenReturn(Map.of("result", "ok"));
        task.getValue().run();
        verify(uploader).destroy(eq("dish"), anyMap());
        verifyNoMoreInteractions(uploader);
    }

    @Test
    void rollbackNeverQueuesCleanup() {
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            events.publishEvent(new AccountImageCleanup.AccountDeleted(List.of("dish")));
            verifyNoInteractions(executor, cloudinary);
            status.setRollbackOnly();
        });
        verifyNoInteractions(executor, cloudinary);
    }

    @Test
    void rejectedOrFailedDeletionNeverQueuesCleanupOrRevokesSessions() {
        User user = member();
        user.setRecipes(List.of(recipe(user, "dish")));
        user.setRole(UserRole.ADMIN);
        assertThrows(AccessDeniedException.class, () -> service.deleteUser(42L));
        user.setRole(UserRole.USER);
        doThrow(new IllegalStateException()).when(users).delete(user);
        assertThrows(IllegalStateException.class, () -> service.deleteUser(42L));
        verifyNoInteractions(executor, cloudinary, sessions);
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void retriesOnceAndContinuesWithoutLoggingPrivateValues(CapturedOutput output) throws IOException {
        User user = member();
        user.setRecipes(List.of(recipe(user, "private-key-1"), recipe(user, "private-key-2")));
        Uploader uploader = mock(Uploader.class);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.destroy(eq("private-key-1"), anyMap())).thenThrow(new IOException("provider-details"));
        when(uploader.destroy(eq("private-key-2"), anyMap()))
                .thenReturn(Map.of("result", "error"), Map.of("result", "not found"));
        service.deleteUser(42L);
        var task = ArgumentCaptor.forClass(Runnable.class);
        verify(executor).execute(task.capture());
        task.getValue().run();
        verify(uploader, times(2)).destroy(eq("private-key-1"), anyMap());
        verify(uploader, times(2)).destroy(eq("private-key-2"), anyMap());
        assertTrue(output.getAll().contains("misslyckades för 1"));
        assertFalse(output.getAll().contains("private-key"));
        assertFalse(output.getAll().contains("provider-details"));
    }

    private User member() {
        User user = new User();
        user.setId(42L);
        user.setRole(UserRole.USER);
        when(users.findById(42L)).thenReturn(Optional.of(user));
        return user;
    }

    private Recipe recipe(User owner, String id) {
        Recipe recipe = new Recipe();
        recipe.setCreatedBy(owner);
        Image image = new Image();
        image.setUrl("https://example.test/untrusted");
        image.setPublicId(id);
        recipe.setImage(image);
        return recipe;
    }
}
