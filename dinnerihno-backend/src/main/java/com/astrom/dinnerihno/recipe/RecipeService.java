package com.astrom.dinnerihno.recipe;

import com.astrom.dinnerihno.image.CloudinaryDeletion;
import com.astrom.dinnerihno.image.Image;
import com.astrom.dinnerihno.mapper.DtoMapper;
import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserRepository;
import com.cloudinary.Cloudinary;
import jakarta.transaction.Transactional;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
@RequiredArgsConstructor
public class RecipeService {

    private final RecipeRepository recipeRepository;
    private final UserRepository userRepository;
    private final DtoMapper dtoMapper;
    private final Cloudinary cloudinary;

    public RecipeDTO createRecipe(RecipeCreateDTO dto, Long userId) {
        // hämta användaren från DB baserat på inloggad användares id
        User createdBy = userRepository.findById(userId)
                .orElseThrow(() -> new IllegalArgumentException("User not found"));

        // konvertera till entity
        Recipe recipe = dtoMapper.toRecipeEntity(dto, createdBy);

        // spara
        Recipe saved = recipeRepository.save(recipe);

        // konvertera tillbaka till DTO
        return dtoMapper.toRecipeDto(saved);
    }

    public List<RecipeDTO> getAllRecipes() {
        return recipeRepository.findAll().stream()
                .map(dtoMapper::toRecipeDto)
                .toList();
    }

    public List<RecipeDTO> getUserRecipes(Long userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new RuntimeException("User not found"));

        return recipeRepository.findByCreatedBy(user).stream()
                .map(dtoMapper::toRecipeDto)
                .toList();
    }

    private Recipe getOwnedRecipe(Long recipeId, Long userId) {
        Recipe recipe = recipeRepository.findById(recipeId)
                .orElseThrow(() -> new RuntimeException("Recipe not found"));

        User owner = recipe.getCreatedBy();
        if (userId == null || owner == null || !userId.equals(owner.getId())) {
            throw new AccessDeniedException("You can only manage your own recipes");
        }
        return recipe;
    }

    public RecipeDTO updateRecipe(Long recipeId, RecipeCreateDTO dto, Long userId) {
        Recipe recipe = getOwnedRecipe(recipeId, userId);

        recipe.setName(dto.getName());
        recipe.setDescription(dto.getDescription());
        recipe.getIngredients().clear();
        recipe.getIngredients().addAll(
                dto.getIngredients().stream()
                        .map(i -> dtoMapper.toIngredientEntity(i, recipe))
                        .toList()
        );

        Recipe saved = recipeRepository.save(recipe);
        return dtoMapper.toRecipeDto(saved);
    }

    @Transactional
    public void deleteRecipe(Long recipeId, Long userId) {
        Recipe recipe = getOwnedRecipe(recipeId, userId);
        Image image = recipe.getImage();
        String publicId = image == null ? null : image.getPublicId();

        // Kaskaden tar bort bildposten. Kontrollera lokala hinder innan bilden tas bort externt.
        recipeRepository.delete(recipe);
        recipeRepository.flush();
        CloudinaryDeletion.delete(cloudinary, publicId);
    }
}

