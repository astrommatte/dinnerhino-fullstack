package com.astrom.dinnerihno.user;

import com.astrom.dinnerihno.security.AccountAccess;
import com.astrom.dinnerihno.setting.SettingService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;

import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@SpringJUnitConfig(UserControllerSecurityTest.MethodSecurityConfig.class)
class UserControllerSecurityTest {
    @Configuration(proxyBeanMethods = false)
    @EnableMethodSecurity
    @Import(UserController.class)
    static class MethodSecurityConfig {
    }

    @Autowired
    private UserController controller;

    @MockitoBean
    private UserService userService;

    @MockitoBean
    private SettingService settingService;

    @MockitoBean
    private AccountAccess access;

    @Test
    @WithMockUser(roles = "USER")
    void regularUserCannotAdministerUsers() {
        CreateUserDTO update = new CreateUserDTO();
        update.setActive(true);
        PasswordChangeDTO password = new PasswordChangeDTO();
        password.setNewPassword("test-password");

        assertThrows(AccessDeniedException.class, controller::getAllUsers);
        assertThrows(AccessDeniedException.class, () -> controller.updateUser(42L, update));
        assertThrows(AccessDeniedException.class, () -> controller.updateUserActive(42L, update));
        assertThrows(AccessDeniedException.class, () -> controller.changePassword(42L, password));
        assertThrows(AccessDeniedException.class, () -> controller.deleteUser(42L));
        verifyNoInteractions(userService, access);
    }

    @Test
    @WithMockUser(roles = "ADMIN")
    void adminCanAccessUserAdministration() {
        when(access.changeAccount(any())).thenAnswer(call -> call.getArgument(0, Supplier.class).get());
        CreateUserDTO update = new CreateUserDTO();
        update.setActive(true);
        PasswordChangeDTO password = new PasswordChangeDTO();
        password.setNewPassword("test-password");

        controller.getAllUsers();
        controller.updateUser(42L, update);
        controller.updateUserActive(42L, update);
        controller.changePassword(42L, password);
        controller.deleteUser(42L);

        verify(userService).getAllUsers();
        verify(userService).updateUser(42L, update);
        verify(userService).updateUserActive(42L, update);
        verify(userService).changePassword(42L, password.getNewPassword());
        verify(userService).deleteUser(42L);
    }
}
