package com.astrom.dinnerihno.image;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;

@RestController
@RequestMapping("/api/images")
@RequiredArgsConstructor
public class ImageController {

    private final ImageService imageService;

    @PostMapping("/upload")
    public ResponseEntity<ImageDTO> upload(@RequestParam("file") MultipartFile file,
                                           @RequestParam("recipeId") Long recipeId) throws IOException {
        return ResponseEntity.ok(toImageDto(imageService.uploadImage(file, recipeId)));
    }

    @GetMapping("/{id}")
    public ResponseEntity<ImageDTO> getImage(@PathVariable Long id) {
        return ResponseEntity.ok(toImageDto(imageService.getImageById(id)));
    }

    @DeleteMapping("/recipe/{recipeId}")
    public ResponseEntity<String> deleteImageFromRecipe(@PathVariable Long recipeId) {
        imageService.deleteImageForRecipe(recipeId);
        return ResponseEntity.ok("Bilden har tagits bort från receptet.");
    }

    @ExceptionHandler(IOException.class)
    public ResponseEntity<Void> handleImageIOException() {
        return ResponseEntity.internalServerError().build();
    }

    private ImageDTO toImageDto(Image image) {
        ImageDTO dto = new ImageDTO();
        dto.setId(image.getId());
        dto.setUrl(image.getUrl());
        return dto;
    }
}
