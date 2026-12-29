package com.astrom.dinnerihno.recipe;

import com.astrom.dinnerihno.security.CustomUserPrincipal;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/recipes")
@RequiredArgsConstructor
public class RecipeController {

    private final RecipeService recipeService;

    @PostMapping
    public ResponseEntity<RecipeDTO> createRecipe(@RequestBody RecipeCreateDTO dto,
                                                  @AuthenticationPrincipal CustomUserPrincipal principal) {
        RecipeDTO created = recipeService.createRecipe(dto, principal.getId());
        return ResponseEntity.ok(created);
    }


    @GetMapping
    public ResponseEntity<List<RecipeDTO>> getAllRecipes() {
        return ResponseEntity.ok(recipeService.getAllRecipes());
    }

    @GetMapping("/my")
    public ResponseEntity<List<RecipeDTO>> getUserRecipes(@AuthenticationPrincipal CustomUserPrincipal principal) {
        return ResponseEntity.ok(recipeService.getUserRecipes(principal.getId()));
    }

    @PutMapping("/{id}")
    public ResponseEntity<RecipeDTO> updateRecipe(@PathVariable Long id,
                                                  @RequestBody RecipeCreateDTO dto,
                                                  @AuthenticationPrincipal CustomUserPrincipal principal) {
        return ResponseEntity.ok(recipeService.updateRecipe(id, dto, principal.getId()));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteRecipe(@PathVariable Long id,
                                             @AuthenticationPrincipal CustomUserPrincipal principal) {
        recipeService.deleteRecipe(id, principal.getId());
        return ResponseEntity.noContent().build();
    }
}


