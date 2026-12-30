package com.astrom.dinnerihno.user;

import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;

@Component
class EmailLimits {
    private static final long WINDOW = Duration.ofMinutes(15).toMillis();
    private final Map<String, Bucket> buckets = new HashMap<>();
    private final Clock clock;
    private long nextCleanup;

    EmailLimits() {
        this(Clock.systemUTC());
    }

    EmailLimits(Clock clock) {
        this.clock = clock;
    }

    private record Bucket(long expires, int count) {}

    // Samma gränser gäller även okända adresser. Begränsa också minnet per instans.
    synchronized boolean allow(String key, int limit) {
        long now = clock.millis();
        if (now >= nextCleanup) {
            buckets.values().removeIf(bucket -> bucket.expires() <= now);
            nextCleanup = now + 60_000;
        }
        Bucket bucket = buckets.get(key);
        if (bucket == null && buckets.size() >= 10_000) return false;
        if (bucket == null || bucket.expires() <= now) bucket = new Bucket(now + WINDOW, 0);
        if (bucket.count() >= limit) return false;
        buckets.put(key, new Bucket(bucket.expires(), bucket.count() + 1));
        return true;
    }
}
