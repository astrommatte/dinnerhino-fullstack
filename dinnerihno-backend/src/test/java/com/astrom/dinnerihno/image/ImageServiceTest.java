package com.astrom.dinnerihno.image;

import com.astrom.dinnerihno.recipe.Recipe;
import com.astrom.dinnerihno.recipe.RecipeRepository;
import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserRole;
import com.astrom.dinnerihno.user.UserService;
import com.cloudinary.Cloudinary;
import com.cloudinary.Uploader;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;
import java.util.zip.CRC32;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.params.provider.Arguments.arguments;
import static org.mockito.AdditionalAnswers.returnsFirstArg;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class ImageServiceTest {
    private static final Long RECIPE_ID = 17L;
    private static final int TWO_MIB = 2 * 1024 * 1024;
    private static final byte[] VP8 = Base64.getDecoder().decode(
            "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA");
    private static final byte[] VP8L = Base64.getDecoder().decode(
            "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==");
    private static final byte[] VP8X = Base64.getDecoder().decode(
            "UklGRiwAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==");
    private final ImageRepository images = mock(ImageRepository.class);
    private final RecipeRepository recipes = mock(RecipeRepository.class);
    private final UserService users = mock(UserService.class);
    private final Cloudinary cloudinary = mock(Cloudinary.class);
    private final Uploader uploader = mock(Uploader.class);
    private final MultipartFile file = mock(MultipartFile.class);
    private final ImageService service = new ImageService(images, recipes, cloudinary, users);

    @ParameterizedTest
    @EnumSource(UserRole.class)
    void ownerCanUploadByIdEvenAfterNameChange(UserRole role) throws IOException {
        Recipe recipe = recipeWithOwner();
        signIn(1234L, "renamed", role);
        byte[] bytes = imageBytes("jpeg", 2, 2);
        MockMultipartFile jpeg = new MockMultipartFile("file", "dish.jpg", "image/jpeg", bytes);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.upload(eq(bytes), anyMap())).thenReturn(Map.of(
                "public_id", "dish", "secure_url", "https://example.test/dish.jpg"));
        when(images.save(any(Image.class))).then(returnsFirstArg());

        Image saved = service.uploadImage(jpeg, RECIPE_ID);

        assertSame(recipe, saved.getRecipe());
        assertEquals("dish.jpg", saved.getFileName());
        assertEquals("dish", saved.getPublicId());
        assertEquals("https://example.test/dish.jpg", saved.getUrl());
        verify(images).save(saved);
    }

    @ParameterizedTest(name = "[{index}] {0}")
    @MethodSource("validImages")
    void acceptsSupportedImagesUpToAndIncludingTheLimits(String type, byte[] bytes) throws IOException {
        recipeWithOwner();
        signIn(1234L, "owner", UserRole.USER);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.upload(eq(bytes), anyMap())).thenReturn(Map.of(
                "public_id", "dish", "secure_url", "https://example.test/dish"));
        when(images.save(any(Image.class))).then(returnsFirstArg());

        Image saved = service.uploadImage(new MockMultipartFile("file", "dish", type, bytes), RECIPE_ID);

        verify(uploader).upload(eq(bytes), anyMap());
        verify(images).save(saved);
    }

    @Test
    void failedSaveCleansUpOnlyTheNewUpload() throws IOException {
        recipeWithOwner();
        signIn(1234L, "owner", UserRole.USER);
        byte[] bytes = imageBytes("png", 2, 2);
        var upload = new MockMultipartFile("file", "dish.png", "image/png", bytes);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.upload(eq(bytes), anyMap())).thenReturn(Map.of(
                "public_id", "new-image", "secure_url", "https://example.test/dish.png"));
        when(uploader.destroy(eq("new-image"), anyMap())).thenReturn(Map.of("result", "ok"));
        when(images.save(any(Image.class))).thenThrow(new IllegalStateException("internal data"));

        IOException error = assertThrows(IOException.class, () -> service.uploadImage(upload, RECIPE_ID));
        assertNull(error.getCause());
        verify(uploader).destroy(eq("new-image"), anyMap());
    }

    private static Stream<Arguments> validImages() throws IOException {
        return Stream.of(
                arguments("image/png", pngAtSizeLimit()),
                arguments("image/png", imageBytes("png", 4000, 4000)),
                arguments("image/webp", VP8),
                arguments("image/webp", VP8L),
                arguments("image/webp", VP8X));
    }

    @ParameterizedTest(name = "[{index}] {0} → {2}")
    @MethodSource("invalidImages")
    void rejectsInvalidImageBeforeUpload(String type, byte[] bytes, HttpStatus expected) {
        assertRejected(new MockMultipartFile("file", "dish.png", type, bytes), expected);
    }

    private static Stream<Arguments> invalidImages() throws IOException {
        byte[] png = imageBytes("png", 2, 2);
        byte[] brokenPng = png.clone();
        brokenPng[brokenPng.length - 1] ^= 1;
        byte[] invalidChunk = VP8L.clone();
        invalidChunk[16] = 100;
        byte[] animated = VP8X.clone();
        animated[20] |= 2;
        byte[] mismatchedCanvas = VP8X.clone();
        mismatchedCanvas[24] = 1;
        return Stream.of(
                arguments(null, png, HttpStatus.UNSUPPORTED_MEDIA_TYPE),
                arguments("image/gif", png, HttpStatus.UNSUPPORTED_MEDIA_TYPE),
                arguments("image/webp", png, HttpStatus.UNSUPPORTED_MEDIA_TYPE),
                arguments("image/png", VP8L, HttpStatus.UNSUPPORTED_MEDIA_TYPE),
                arguments("image/jpeg", new byte[]{1, 2, 3}, HttpStatus.UNSUPPORTED_MEDIA_TYPE),
                arguments("image/jpeg", new byte[]{-1, -40, -1, -39}, HttpStatus.BAD_REQUEST),
                arguments("image/png", brokenPng, HttpStatus.BAD_REQUEST),
                arguments("image/png", animatedPng(png), HttpStatus.BAD_REQUEST),
                arguments("image/png", imageBytes("png", 8193, 1), HttpStatus.BAD_REQUEST),
                arguments("image/png", imageBytes("png", 1, 8193), HttpStatus.BAD_REQUEST),
                arguments("image/png", imageBytes("png", 4000, 4001), HttpStatus.BAD_REQUEST),
                arguments("image/webp", Base64.getDecoder().decode("UklGRgQAAABXRUJQ"), HttpStatus.BAD_REQUEST),
                arguments("image/webp", invalidChunk, HttpStatus.BAD_REQUEST),
                arguments("image/webp", animated, HttpStatus.BAD_REQUEST),
                arguments("image/webp", mismatchedCanvas, HttpStatus.BAD_REQUEST));
    }

    @Test
    void enforcesSizeLimitEvenIfDeclaredSizeIsSmaller() throws IOException {
        byte[] oversized = Arrays.copyOf(pngAtSizeLimit(), TWO_MIB + 1);
        MultipartFile oversizedUpload = new MockMultipartFile("file", "dish.png", "image/png", oversized) {
            @Override
            public long getSize() {
                return TWO_MIB;
            }
        };
        assertRejected(oversizedUpload, HttpStatus.PAYLOAD_TOO_LARGE);
    }

    private void assertRejected(MultipartFile upload, HttpStatus expected) {
        Recipe recipe = recipeWithOwner();
        signIn(1234L, "owner", UserRole.USER);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.uploadImage(upload, RECIPE_ID));

        assertEquals(expected, error.getStatusCode());
        assertNull(recipe.getImage());
        verifyNoSideEffects();
    }

    private static byte[] imageBytes(String format, int width, int height) throws IOException {
        int type = format.equals("png") ? BufferedImage.TYPE_BYTE_BINARY : BufferedImage.TYPE_INT_RGB;
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (var output = new MemoryCacheImageOutputStream(bytes)) {
            ImageIO.write(new BufferedImage(width, height, type), format, output);
        }
        return bytes.toByteArray();
    }

    private static byte[] animatedPng(byte[] png) {
        // Insert an animation control chunk after IHDR. ImageIO would only decode frame zero.
        ByteBuffer data = ByteBuffer.allocate(png.length + 20);
        data.put(png, 0, 33).putInt(8).putInt(0x6163544c).putInt(2).putInt(0);
        CRC32 crc = new CRC32();
        crc.update(data.array(), 37, 12);
        return data.putInt((int) crc.getValue()).put(png, 33, png.length - 33).array();
    }

    private static byte[] pngAtSizeLimit() throws IOException {
        // Add a valid tEXt chunk immediately before IEND to reach exactly 2 MiB.
        byte[] png = imageBytes("png", 8192, 1);
        int length = TWO_MIB - png.length - 12;
        ByteBuffer output = ByteBuffer.allocate(TWO_MIB).put(png, 0, png.length - 12).putInt(length);
        int start = output.position();
        output.putInt(0x74455874).put((byte) 'K').put((byte) 0);
        Arrays.fill(output.array(), output.position(), start + 4 + length, (byte) 'x');
        CRC32 crc = new CRC32();
        crc.update(output.array(), start, 4 + length);
        return output.position(start + 4 + length).putInt((int) crc.getValue())
                .put(png, png.length - 12, 12).array();
    }

    @ParameterizedTest
    @EnumSource(UserRole.class)
    void ownerCanDeleteByIdEvenAfterNameChange(UserRole role) throws IOException {
        Recipe recipe = recipeWithOwner();
        Image original = attachImage(recipe);
        signIn(1234L, "renamed", role);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.destroy(eq("dish"), anyMap())).thenReturn(Map.of("result", "ok"));

        service.deleteImageForRecipe(RECIPE_ID);

        verify(uploader).destroy(eq("dish"), anyMap());
        assertNull(recipe.getImage());
        assertNull(original.getRecipe());
        verify(recipes).save(recipe);
        verifyNoInteractions(images);
    }

    @Test
    void missingRemoteImageCanStillBeRemovedLocally() throws IOException {
        Recipe recipe = recipeWithOwner();
        attachImage(recipe);
        signIn(1234L, "owner", UserRole.USER);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.destroy(eq("dish"), anyMap())).thenReturn(Map.of("result", "not found"));

        service.deleteImageForRecipe(RECIPE_ID);

        verify(uploader).destroy(eq("dish"), anyMap());
        assertNull(recipe.getImage());
        verify(recipes).save(recipe);
        verifyNoInteractions(images);
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = "  ")
    void legacyUrlWithoutPublicIdIsOnlyRemovedLocally(String publicId) throws IOException {
        Recipe recipe = recipeWithOwner();
        Image image = attachImage(recipe);
        image.setUrl("https://example.test/legacy.jpg");
        image.setPublicId(publicId);
        signIn(1234L, "owner", UserRole.USER);

        service.deleteImageForRecipe(RECIPE_ID);

        assertNull(recipe.getImage());
        verify(recipes).save(recipe);
        verifyNoInteractions(cloudinary, uploader, images);
    }

    @ParameterizedTest
    @MethodSource("failedDeletions")
    void unconfirmedDeletionPreservesImageReference(Map<String, Object> response) throws IOException {
        Recipe recipe = recipeWithOwner();
        Image original = attachImage(recipe);
        signIn(1234L, "owner", UserRole.USER);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.destroy(eq("dish"), anyMap())).thenReturn(response);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> service.deleteImageForRecipe(RECIPE_ID));

        assertEquals(HttpStatus.BAD_GATEWAY, error.getStatusCode());
        assertThat(error.getMessage()).doesNotContain("private provider details");
        assertSame(original, recipe.getImage());
        assertSame(recipe, original.getRecipe());
        assertEquals("dish", original.getPublicId());
        verify(uploader).destroy(eq("dish"), anyMap());
        verify(recipes, never()).save(any(Recipe.class));
        verifyNoInteractions(images);
    }

    private static Stream<Map<String, Object>> failedDeletions() {
        return Stream.of(null, Map.of(), Map.of("result", "private provider details"), Map.of("result", false));
    }

    @ParameterizedTest
    @EnumSource(UserRole.class)
    void matchingNameDoesNotAuthorizeAnotherAccountToUpload(UserRole role) {
        Recipe recipe = recipeWithOwner();
        signIn(5678L, "owner", role);

        assertThrows(AccessDeniedException.class, () -> service.uploadImage(file, RECIPE_ID));

        assertNull(recipe.getImage());
        verifyNoSideEffects();
    }

    @ParameterizedTest
    @EnumSource(UserRole.class)
    void matchingNameDoesNotAuthorizeAnotherAccountToDelete(UserRole role) {
        Recipe recipe = recipeWithOwner();
        Image original = attachImage(recipe);
        signIn(5678L, "owner", role);

        assertThrows(AccessDeniedException.class, () -> service.deleteImageForRecipe(RECIPE_ID));

        assertSame(original, recipe.getImage());
        verifyNoSideEffects();
    }

    @Test
    void missingCurrentUserIdNeverGrantsOwnership() {
        Recipe recipe = recipeWithOwner();
        signIn(null, "owner", UserRole.USER);

        assertThrows(AccessDeniedException.class, () -> service.uploadImage(file, RECIPE_ID));
        Image original = attachImage(recipe);
        assertThrows(AccessDeniedException.class, () -> service.deleteImageForRecipe(RECIPE_ID));

        assertSame(original, recipe.getImage());
        verifyNoSideEffects();
    }

    @Test
    void missingRecipeRejectsBothOperationsBeforeAnySideEffects() {
        signIn(1234L, "owner", UserRole.USER);
        when(recipes.findById(RECIPE_ID)).thenReturn(Optional.empty());

        ResponseStatusException upload = assertThrows(ResponseStatusException.class,
                () -> service.uploadImage(file, RECIPE_ID));
        ResponseStatusException deletion = assertThrows(ResponseStatusException.class,
                () -> service.deleteImageForRecipe(RECIPE_ID));

        assertEquals(HttpStatus.NOT_FOUND, upload.getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND, deletion.getStatusCode());
        verifyNoSideEffects();
    }

    private Recipe recipeWithOwner() {
        User owner = new User();
        owner.setId(1234L);
        owner.setUsername("owner");
        Recipe recipe = new Recipe();
        recipe.setId(RECIPE_ID);
        recipe.setCreatedBy(owner);
        when(recipes.findById(RECIPE_ID)).thenReturn(Optional.of(recipe));
        return recipe;
    }

    private Image attachImage(Recipe recipe) {
        Image image = new Image();
        image.setPublicId("dish");
        image.setRecipe(recipe);
        recipe.setImage(image);
        return image;
    }

    private void signIn(Long id, String username, UserRole role) {
        User user = new User();
        user.setId(id);
        user.setUsername(username);
        user.setRole(role);
        when(users.getCurrentUser()).thenReturn(user);
    }

    private void verifyNoSideEffects() {
        verifyNoInteractions(file, cloudinary, uploader, images);
        verify(recipes, never()).save(any(Recipe.class));
    }
}
