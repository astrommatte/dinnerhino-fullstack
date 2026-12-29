package com.astrom.dinnerihno.image;

import com.cloudinary.Cloudinary;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.Map;

public final class CloudinaryDeletion {
    private CloudinaryDeletion() {}

    // Äldre bilder kan ha enbart en URL. Härled aldrig ett publicId från användarens text.
    public static void delete(Cloudinary cloudinary, String publicId) {
        if (publicId == null || publicId.isBlank()) return;

        try {
            Map<?, ?> response = cloudinary.uploader().destroy(publicId, Map.of());
            Object result = response == null ? null : response.get("result");
            if ("ok".equals(result) || "not found".equals(result)) return;
        } catch (IOException | RuntimeException ignored) {
            // Leverantörens felsvar kan innehålla identifierare och anslutningsuppgifter.
        }
        throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Image deletion failed");
    }
}
