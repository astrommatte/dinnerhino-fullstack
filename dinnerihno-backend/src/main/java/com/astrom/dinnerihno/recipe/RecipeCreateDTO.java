package com.astrom.dinnerihno.recipe;

import com.astrom.dinnerihno.ingredient.IngredientCreateDTO;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
@JsonIgnoreProperties("image")
public class RecipeCreateDTO {
    private String name;
    private String description;
    private int servings;
    private List<IngredientCreateDTO> ingredients = new ArrayList<>();
}
