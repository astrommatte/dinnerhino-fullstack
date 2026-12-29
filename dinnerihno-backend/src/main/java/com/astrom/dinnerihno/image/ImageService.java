package com.astrom.dinnerihno.image;

import com.astrom.dinnerihno.recipe.Recipe;
import com.astrom.dinnerihno.recipe.RecipeRepository;
import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserService;
import com.cloudinary.Cloudinary;
import jakarta.transaction.Transactional;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.Map;

@Service
@RequiredArgsConstructor
@Slf4j
public class ImageService {

    private final ImageRepository imageRepository;
    private final RecipeRepository recipeRepository;
    private final Cloudinary cloudinary;
    private final UserService userService;

    public Image uploadImage(MultipartFile file, Long recipeId) throws IOException {
        Recipe recipe = getOwnedRecipe(recipeId);
        if (recipe.getImage() != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Remove the existing image first");
        }
        byte[] content = ImageUploadValidator.readValidated(file);
        Map<?, ?> uploadResult;
        try {
            uploadResult = cloudinary.uploader().upload(content, Map.of());
        } catch (IOException | RuntimeException ignored) {
            throw new IOException("Image upload failed");
        }
        if (uploadResult == null || !(uploadResult.get("public_id") instanceof String publicId)
                || publicId.isBlank()) {
            throw new IOException("Invalid image upload response");
        }

        try {
            if (!(uploadResult.get("secure_url") instanceof String url) || !url.startsWith("https://")) {
                throw new IOException("Invalid image upload response");
            }
            Image image = new Image();
            image.setFileName(file.getOriginalFilename());
            image.setUrl(url);
            image.setPublicId(publicId);
            image.setRecipe(recipe);
            return imageRepository.save(image);
        } catch (IOException | RuntimeException failure) {
            // Exempelvis kan receptet ha tagits bort medan uppladdningen pågick.
            try {
                CloudinaryDeletion.delete(cloudinary, publicId);
            } catch (ResponseStatusException ignored) {
                log.error("Kunde inte städa upp en osparad receptbild.");
            }
            throw new IOException("Image could not be saved");
        }
    }

    public Image getImageById(Long id) {
        return imageRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Image not found: " + id));
    }

    @Transactional
    public void deleteImageForRecipe(Long recipeId) {
        Recipe recipe = getOwnedRecipe(recipeId);
        Image image = recipe.getImage();
        if (image == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Recipe has no image");
        }

        CloudinaryDeletion.delete(cloudinary, image.getPublicId());
        // orphanRemoval tar bort bildposten tillsammans med kopplingen.
        recipe.setImage(null);
        image.setRecipe(null);
        recipeRepository.save(recipe);
    }

    private Recipe getOwnedRecipe(Long recipeId) {
        User currentUser = userService.getCurrentUser();
        Recipe recipe = recipeRepository.findById(recipeId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Recipe not found"));

        User owner = recipe.getCreatedBy();
        if (currentUser == null || currentUser.getId() == null || owner == null
                || !currentUser.getId().equals(owner.getId())) {
            throw new AccessDeniedException("You can only manage images for your own recipes");
        }
        return recipe;
    }
}
