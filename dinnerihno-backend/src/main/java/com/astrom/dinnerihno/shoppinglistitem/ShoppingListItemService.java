package com.astrom.dinnerihno.shoppinglistitem;

import com.astrom.dinnerihno.ingredient.Ingredient;
import com.astrom.dinnerihno.mapper.DtoMapper;
import com.astrom.dinnerihno.recipe.Recipe;
import com.astrom.dinnerihno.recipe.RecipeRepository;
import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
@RequiredArgsConstructor
public class ShoppingListItemService {
    private final ShoppingListItemRepository shoppingListRepository;
    private final RecipeRepository recipeRepository;
    private final UserRepository userRepository;
    private final DtoMapper dtoMapper;

    public void addRecipeToShoppingList(Long recipeId, Long userId) {
        User currentUser = userRepository.findById(userId)
                .orElseThrow(() -> new RuntimeException("User not found"));
        Recipe recipe = recipeRepository.findById(recipeId)
                .orElseThrow(() -> new RuntimeException("Recipe not found"));


        for (Ingredient ingredient : recipe.getIngredients()) {
            // Skapa DTO först
            ShoppingListItemCreateDTO itemDto = new ShoppingListItemCreateDTO();
            itemDto.setIngredientName(ingredient.getName());
            itemDto.setQuantity(ingredient.getQuantity());

            // Använd mapper för att skapa entity
            ShoppingListItem item = dtoMapper.toShoppingListItemEntity(itemDto, currentUser);
            item.setRecipe(recipe);
            shoppingListRepository.save(item);
        }
    }

    public List<ShoppingListItemDTO> getShoppingListDto(Long userId) {
        return shoppingListRepository.findByUserId(userId).stream()
                .map(dtoMapper::toShoppingListItemDto)
                .toList();
    }

    private ShoppingListItem getOwnedItem(Long itemId, Long userId) {
        ShoppingListItem item = shoppingListRepository.findById(itemId)
                .orElseThrow(() -> new RuntimeException("Item not found"));

        User owner = item.getUser();
        if (userId == null || owner == null || !userId.equals(owner.getId())) {
            throw new AccessDeniedException("You can only manage your own items");
        }
        return item;
    }

    public void removeShoppingListItem(Long itemId, Long userId) {
        ShoppingListItem item = getOwnedItem(itemId, userId);
        shoppingListRepository.delete(item);
    }

    public ShoppingListItemDTO updateItem(Long itemId, ShoppingListItemCreateDTO dto, Long userId) {
        ShoppingListItem item = getOwnedItem(itemId, userId);

        item.setIngredientName(dto.getIngredientName());
        item.setQuantity(dto.getQuantity());

        shoppingListRepository.save(item);

        return dtoMapper.toShoppingListItemDto(item);
    }

    public void clearShoppingList(Long userId) {
        List<ShoppingListItem> items = shoppingListRepository.findByUserId(userId);
        shoppingListRepository.deleteAll(items);
    }
}

