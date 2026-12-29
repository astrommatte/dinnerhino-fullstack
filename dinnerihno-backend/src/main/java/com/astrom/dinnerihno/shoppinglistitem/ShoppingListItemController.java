package com.astrom.dinnerihno.shoppinglistitem;

import com.astrom.dinnerihno.security.CustomUserPrincipal;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/shopping-list")
@RequiredArgsConstructor
public class ShoppingListItemController {
    private final ShoppingListItemService shoppingListService;

    @PostMapping("/add/{recipeId}")
    public void addRecipeToShoppingList(@PathVariable Long recipeId,
                                        @AuthenticationPrincipal CustomUserPrincipal principal) {
        shoppingListService.addRecipeToShoppingList(recipeId, principal.getId());
    }

    @GetMapping
    public List<ShoppingListItemDTO> getShoppingList(@AuthenticationPrincipal CustomUserPrincipal principal) {
        return shoppingListService.getShoppingListDto(principal.getId());
    }

    @DeleteMapping("/{itemId}")
    public void removeItem(@PathVariable Long itemId,
                           @AuthenticationPrincipal CustomUserPrincipal principal) {
        shoppingListService.removeShoppingListItem(itemId, principal.getId());
    }

    @DeleteMapping("/clear")
    public void clearShoppingList(@AuthenticationPrincipal CustomUserPrincipal principal) {
        shoppingListService.clearShoppingList(principal.getId());
    }


    @PutMapping("/{itemId}")
    public ShoppingListItemDTO updateItem(@PathVariable Long itemId,
                                          @RequestBody ShoppingListItemCreateDTO dto,
                                          @AuthenticationPrincipal CustomUserPrincipal principal) {
        return shoppingListService.updateItem(itemId, dto, principal.getId());
    }
}

