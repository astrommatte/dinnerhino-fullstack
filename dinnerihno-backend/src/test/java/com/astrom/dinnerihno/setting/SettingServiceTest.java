package com.astrom.dinnerihno.setting;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class SettingServiceTest {
    private final SettingRepository settings = mock(SettingRepository.class);
    private final SettingService service = new SettingService(settings);

    @Test
    void missingRegistrationPolicyDefaultsToClosedWithoutCreatingSettings() {
        when(settings.findTopByOrderByIdAsc()).thenReturn(Optional.empty());
        assertFalse(service.isUserRegistrationAllowed());
        verify(settings).findTopByOrderByIdAsc();
        verifyNoMoreInteractions(settings);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void honorsTheSelectedSettingForReadsAndUpdates(boolean allowed) {
        Setting setting = new Setting();
        setting.setAllowUserRegistration(allowed);
        when(settings.findTopByOrderByIdAsc()).thenReturn(Optional.of(setting));
        assertEquals(allowed, service.isUserRegistrationAllowed());
        service.updateAllowUserRegistration(!allowed);
        verify(settings).save(setting);
        assertEquals(!allowed, service.isUserRegistrationAllowed());
    }

    @Test
    void registrationCanBeExplicitlyEnabledOnFirstSetup() {
        when(settings.findTopByOrderByIdAsc()).thenReturn(Optional.empty());
        service.updateAllowUserRegistration(true);
        var saved = ArgumentCaptor.forClass(Setting.class);
        verify(settings).save(saved.capture());
        assertTrue(saved.getValue().isAllowUserRegistration());
    }
}
