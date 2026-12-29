package com.astrom.dinnerihno.security;

import org.junit.jupiter.api.Test;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;

import static org.junit.jupiter.api.Assertions.assertEquals;

class LoggingConfigurationTest {
    @Test
    void defaultConfigurationDoesNotLogQueriesOrParameters() throws IOException {
        var config = new YamlPropertySourceLoader()
                .load("defaults", new ClassPathResource("application.yaml")).get(0);
        assertEquals(false, config.getProperty("spring.jpa.show-sql"));
        assertEquals("WARN", config.getProperty("logging.level.org.hibernate.SQL"));
        assertEquals("OFF", config.getProperty("logging.level.org.hibernate.orm.jdbc.bind"));
        assertEquals("OFF", config.getProperty("logging.level.org.hibernate.orm.jdbc.extract"));
        assertEquals("OFF", config.getProperty("logging.level.org.hibernate.type.descriptor.sql.BasicBinder"));
    }
}
