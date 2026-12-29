package com.astrom.dinnerihno.recipe;

import com.astrom.dinnerihno.image.Image;
import com.astrom.dinnerihno.mapper.DtoMapper;
import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserRepository;
import com.cloudinary.Cloudinary;
import com.cloudinary.Uploader;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class RecipeServiceTest {
    private static final Long RECIPE_ID = 17L;
    private final RecipeRepository recipes = mock(RecipeRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final Cloudinary cloudinary = mock(Cloudinary.class);
    private final RecipeService service = new RecipeService(recipes, users, new DtoMapper(), cloudinary);

    @Test
    void recipePayloadCannotCreateOrReplaceAnImage() throws Exception {
        User owner = account(1234L, "member");
        RecipeCreateDTO dto = new ObjectMapper().readValue("""
                {"name":"Soup","image":{"id":8,"url":"https://example.test/other.jpg"}}
                """, RecipeCreateDTO.class);
        when(users.findById(owner.getId())).thenReturn(Optional.of(owner));
        when(recipes.save(any(Recipe.class))).thenAnswer(call -> call.getArgument(0));
        assertNull(service.createRecipe(dto, owner.getId()).getImage());

        Recipe recipe = recipeBy(owner);
        Image original = new Image();
        original.setUrl("https://example.test/original.jpg");
        recipe.setImage(original);
        when(recipes.findById(RECIPE_ID)).thenReturn(Optional.of(recipe));
        RecipeDTO updated = service.updateRecipe(RECIPE_ID, dto, owner.getId());
        assertSame(original, recipe.getImage());
        assertEquals(original.getUrl(), updated.getImage().getUrl());
        verifyNoInteractions(cloudinary);
    }

    @Test
    void personalRecipesAreListedForTheAccountResolvedById() {
        User current = account(1234L, "renamed");
        Recipe recipe = recipeBy(current);
        when(users.findById(current.getId())).thenReturn(Optional.of(current));
        when(recipes.findByCreatedBy(current)).thenReturn(List.of(recipe));

        List<RecipeDTO> result = service.getUserRecipes(current.getId());

        assertEquals(List.of(RECIPE_ID), result.stream().map(RecipeDTO::getId).toList());
        assertEquals(current.getId(), result.get(0).getCreatedById());
    }

    @Test
    void matchingUsernameDoesNotAllowAnotherAccountToEditOrDeleteTheRecipeOrImage() {
        Recipe recipe = recipeBy(account(1234L, "member"));
        User other = account(5678L, "member");
        Image original = new Image();
        recipe.setImage(original);
        when(recipes.findById(RECIPE_ID)).thenReturn(Optional.of(recipe));

        assertThrows(AccessDeniedException.class, () -> service.updateRecipe(RECIPE_ID, changes(), other.getId()));
        assertThrows(AccessDeniedException.class, () -> service.deleteRecipe(RECIPE_ID, other.getId()));

        assertEquals("Soup", recipe.getName());
        assertSame(original, recipe.getImage());
        verify(recipes, never()).save(any(Recipe.class));
        verify(recipes, never()).delete(any(Recipe.class));
        verifyNoInteractions(cloudinary);
    }

    @Test
    void ownerCanEditAndDeleteByIdAfterUsernameChange() {
        Recipe recipe = recipeBy(account(1234L, "member"));
        User renamed = account(1234L, "renamed");
        when(recipes.findById(RECIPE_ID)).thenReturn(Optional.of(recipe));
        when(recipes.save(recipe)).thenReturn(recipe);

        RecipeDTO updated = service.updateRecipe(RECIPE_ID, changes(), renamed.getId());

        assertEquals("Stew", updated.getName());
        assertEquals(renamed.getId(), updated.getCreatedById());
        verify(recipes).save(recipe);

        service.deleteRecipe(RECIPE_ID, renamed.getId());

        verify(recipes).delete(recipe);
    }

    @Test
    void deletesTheStoredImageOnlyAfterOwnershipAndLocalConstraintsAreChecked() throws IOException {
        Recipe recipe = ownedRecipeWithImage();
        Uploader uploader = mock(Uploader.class);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.destroy(eq("dish"), anyMap())).thenReturn(Map.of("result", "ok"));
        service.deleteRecipe(RECIPE_ID, 1234L);
        var order = inOrder(recipes, uploader);
        order.verify(recipes).delete(recipe);
        order.verify(recipes).flush();
        order.verify(uploader).destroy(eq("dish"), anyMap());
    }

    @Test
    void failedFlushLeavesImageAlone() {
        ownedRecipeWithImage();
        doThrow(new IllegalStateException()).when(recipes).flush();
        assertThrows(IllegalStateException.class, () -> service.deleteRecipe(RECIPE_ID, 1234L));
        verifyNoInteractions(cloudinary);
    }

    @Test
    void failedProviderDeletionRaisesAnErrorForTransactionRollback() throws IOException {
        ownedRecipeWithImage();
        Uploader uploader = mock(Uploader.class);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.destroy(eq("dish"), anyMap())).thenThrow(new IOException("internal provider error"));
        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.deleteRecipe(RECIPE_ID, 1234L));
        assertEquals(HttpStatus.BAD_GATEWAY, error.getStatusCode());
        assertNull(error.getCause());
    }

    private Recipe ownedRecipeWithImage() {
        Recipe recipe = recipeBy(account(1234L, "member"));
        Image image = new Image();
        image.setPublicId("dish");
        recipe.setImage(image);
        when(recipes.findById(RECIPE_ID)).thenReturn(Optional.of(recipe));
        return recipe;
    }

    private Recipe recipeBy(User owner) {
        Recipe recipe = new Recipe();
        recipe.setId(RECIPE_ID);
        recipe.setCreatedBy(owner);
        recipe.setName("Soup");
        return recipe;
    }

    private RecipeCreateDTO changes() {
        RecipeCreateDTO dto = new RecipeCreateDTO();
        dto.setName("Stew");
        return dto;
    }

    private User account(Long id, String username) {
        User user = new User();
        user.setId(id);
        user.setUsername(username);
        return user;
    }
}
