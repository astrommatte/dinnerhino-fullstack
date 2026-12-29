package com.astrom.dinnerihno.image;

import com.cloudinary.Cloudinary;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.task.TaskExecutor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.concurrent.RejectedExecutionException;

@Component
@Slf4j
public class AccountImageCleanup {
    private final Cloudinary cloudinary;
    private final TaskExecutor executor;

    public AccountImageCleanup(Cloudinary cloudinary, @Qualifier("applicationTaskExecutor") TaskExecutor executor) {
        this.cloudinary = cloudinary;
        this.executor = executor;
    }

    public record AccountDeleted(List<String> imageIds) {
        public AccountDeleted {
            imageIds = List.copyOf(imageIds);
        }

        @Override
        public String toString() {
            return "AccountDeleted[imageCount=" + imageIds.size() + "]";
        }
    }

    // Vid rollback finns kontot kvar. Gör inga nätanrop medan inloggningar väntar på kontolåset.
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void afterDeletion(AccountDeleted event) {
        try {
            executor.execute(() -> deleteImages(event.imageIds()));
        } catch (RejectedExecutionException ignored) {
            log.error("Kunde inte köa bildstädning efter kontoradering. Antal bilder {}", event.imageIds().size());
        }
    }

    private void deleteImages(List<String> ids) {
        int failed = 0;
        for (String id : ids) {
            for (int attempt = 1; attempt <= 2; attempt++) {
                try {
                    CloudinaryDeletion.delete(cloudinary, id);
                    break;
                } catch (ResponseStatusException ignored) {
                    if (attempt == 2) failed++;
                }
            }
        }
        if (failed > 0) {
            log.error("Bildstädning efter kontoradering misslyckades för {} bilder.", failed);
        }
    }
}
