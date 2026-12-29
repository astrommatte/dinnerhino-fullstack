package com.astrom.dinnerihno.shoppinglistitem;

import com.astrom.dinnerihno.ingredient.Ingredient;
import com.astrom.dinnerihno.mapper.DtoMapper;
import com.astrom.dinnerihno.recipe.Recipe;
import com.astrom.dinnerihno.recipe.RecipeRepository;
import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.access.AccessDeniedException;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class ShoppingListItemServiceTest {
    private static final Long ITEM_ID = 18L;
    private final ShoppingListItemRepository items = mock(ShoppingListItemRepository.class);
    private final RecipeRepository recipes = mock(RecipeRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final ShoppingListItemService service =
            new ShoppingListItemService(items, recipes, users, new DtoMapper());

    @Test
    void listingOnlyUsesItemsForTheCurrentAccountId() {
        ShoppingListItem item = itemFor(account(1234L, "renamed"));
        when(items.findByUserId(1234L)).thenReturn(List.of(item));

        List<ShoppingListItemDTO> result = service.getShoppingListDto(1234L);

        assertEquals(List.of(ITEM_ID), result.stream().map(ShoppingListItemDTO::getId).toList());
        verify(items).findByUserId(1234L);
        verifyNoMoreInteractions(items);
    }

    @Test
    void clearingOnlyDeletesItemsSelectedByCurrentAccountId() {
        List<ShoppingListItem> ownItems = List.of(itemFor(account(1234L, "renamed")));
        when(items.findByUserId(1234L)).thenReturn(ownItems);

        service.clearShoppingList(1234L);

        verify(items).findByUserId(1234L);
        verify(items).deleteAll(ownItems);
        verifyNoMoreInteractions(items);
    }

    @Test
    void addingAnotherAccountsRecipePutsIngredientsOnTheCurrentAccountsList() {
        User current = account(1234L, "renamed");
        Recipe recipe = new Recipe();
        recipe.setCreatedBy(account(5678L, "member"));
        Ingredient ingredient = new Ingredient();
        ingredient.setName("Carrot");
        recipe.getIngredients().add(ingredient);
        when(users.findById(current.getId())).thenReturn(Optional.of(current));
        when(recipes.findById(17L)).thenReturn(Optional.of(recipe));

        service.addRecipeToShoppingList(17L, current.getId());

        ArgumentCaptor<ShoppingListItem> saved = ArgumentCaptor.forClass(ShoppingListItem.class);
        verify(items).save(saved.capture());
        assertSame(current, saved.getValue().getUser());
        assertSame(recipe, saved.getValue().getRecipe());
    }

    @Test
    void matchingUsernameDoesNotAllowAnotherAccountToEditOrRemoveAnItem() {
        ShoppingListItem item = itemFor(account(1234L, "member"));
        User other = account(5678L, "member");
        when(items.findById(ITEM_ID)).thenReturn(Optional.of(item));

        assertThrows(AccessDeniedException.class, () -> service.updateItem(ITEM_ID, changes(), other.getId()));
        assertThrows(AccessDeniedException.class, () -> service.removeShoppingListItem(ITEM_ID, other.getId()));

        assertEquals("Carrot", item.getIngredientName());
        assertEquals("1", item.getQuantity());
        verify(items, never()).save(any(ShoppingListItem.class));
        verify(items, never()).delete(any(ShoppingListItem.class));
    }

    @Test
    void ownerCanEditAndRemoveByIdAfterUsernameChange() {
        ShoppingListItem item = itemFor(account(1234L, "member"));
        User renamed = account(1234L, "renamed");
        when(items.findById(ITEM_ID)).thenReturn(Optional.of(item));

        ShoppingListItemDTO updated = service.updateItem(ITEM_ID, changes(), renamed.getId());

        assertEquals("2", updated.getQuantity());
        verify(items).save(item);

        service.removeShoppingListItem(ITEM_ID, renamed.getId());

        verify(items).delete(item);
    }

    private ShoppingListItem itemFor(User owner) {
        ShoppingListItem item = new ShoppingListItem();
        item.setId(ITEM_ID);
        item.setUser(owner);
        item.setIngredientName("Carrot");
        item.setQuantity("1");
        return item;
    }

    private ShoppingListItemCreateDTO changes() {
        ShoppingListItemCreateDTO dto = new ShoppingListItemCreateDTO();
        dto.setIngredientName("Potato");
        dto.setQuantity("2");
        return dto;
    }

    private User account(Long id, String username) {
        User user = new User();
        user.setId(id);
        user.setUsername(username);
        return user;
    }
}
