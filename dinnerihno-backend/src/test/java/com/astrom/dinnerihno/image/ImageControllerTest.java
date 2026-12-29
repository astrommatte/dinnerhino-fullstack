package com.astrom.dinnerihno.image;

import com.astrom.dinnerihno.recipe.Recipe;
import com.astrom.dinnerihno.recipe.RecipeRepository;
import com.astrom.dinnerihno.security.SecurityConfig;
import com.astrom.dinnerihno.user.User;
import com.astrom.dinnerihno.user.UserService;
import com.cloudinary.Cloudinary;
import com.cloudinary.Uploader;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.test.context.support.WithAnonymousUser;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

import java.io.IOException;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.params.provider.Arguments.arguments;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringJUnitWebConfig(ImageControllerTest.WebConfig.class)
@WithMockUser
class ImageControllerTest {
    private static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");

    @Configuration(proxyBeanMethods = false)
    @EnableWebMvc
    @Import({SecurityConfig.class, ImageController.class, ImageService.class})
    static class WebConfig {
    }

    @MockitoBean
    private UserDetailsService userDetailsService;
    @MockitoBean
    private UserService users;
    @MockitoBean
    private RecipeRepository recipes;
    @MockitoBean
    private ImageRepository images;
    @MockitoBean
    private Cloudinary cloudinary;

    private final Uploader uploader = mock(Uploader.class);
    private MockMvc mvc;

    @BeforeEach
    void setUp(@Autowired WebApplicationContext context) {
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void multipartRequiresValidCsrfHeader(boolean includeInvalidToken) throws Exception {
        MockHttpServletRequestBuilder request = uploadRequest();
        if (includeInvalidToken) {
            request.with(csrf().asHeader().useInvalidToken());
        }

        mvc.perform(request)
                .andExpect(status().isForbidden())
                .andExpect(header().string("X-Error-Code", "CSRF_INVALID"));

        verifyNoInteractions(users, recipes, images, cloudinary);
    }

    @Test
    @WithAnonymousUser
    void anonymousRequestsAreRejectedBeforeReachingTheService() throws Exception {
        mvc.perform(upload()).andExpect(status().isUnauthorized());
        mvc.perform(deleteImage()).andExpect(status().isUnauthorized());

        verifyNoInteractions(users, recipes, images, cloudinary);
    }

    @Test
    void nonOwnerGetsForbiddenForBothOperations() throws Exception {
        recipeForCurrentUser(2L);

        mvc.perform(upload())
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist("X-Error-Code"));
        mvc.perform(deleteImage())
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist("X-Error-Code"));

        verify(users, times(2)).getCurrentUser();
        verifyNoInteractions(cloudinary, images);
    }

    @Test
    void missingRecipeReturnsNotFoundForBothOperations() throws Exception {
        when(users.getCurrentUser()).thenReturn(account(1L));
        when(recipes.findById(17L)).thenReturn(Optional.empty());

        mvc.perform(upload()).andExpect(status().isNotFound());
        mvc.perform(deleteImage()).andExpect(status().isNotFound());

        verifyNoInteractions(cloudinary, images);
    }

    @Test
    void missingImageReturnsNotFoundForOwner() throws Exception {
        recipeForCurrentUser(1L);

        mvc.perform(deleteImage()).andExpect(status().isNotFound());

        verifyNoInteractions(cloudinary, images);
    }

    @ParameterizedTest(name = "[{index}] {0} → {2}")
    @MethodSource("invalidUploads")
    void invalidUploadReturnsClientErrorWithoutStoringImage(String type, byte[] bytes, int expected) throws Exception {
        recipeForCurrentUser(1L);

        mvc.perform(uploadRequest(type, bytes).with(csrf().asHeader()))
                .andExpect(status().is(expected));

        verifyNoInteractions(cloudinary, images);
        verify(recipes, never()).save(any(Recipe.class));
    }

    private static Stream<Arguments> invalidUploads() {
        return Stream.of(
                arguments("image/png", new byte[0], 400),
                arguments("image/png", new byte[2 * 1024 * 1024 + 1], 413),
                arguments("image/jpeg", PNG, 415));
    }

    @Test
    void existingImagePreventsReplacement() throws Exception {
        Recipe recipe = recipeForCurrentUser(1L);
        attachImage(recipe);
        Image original = recipe.getImage();

        mvc.perform(upload()).andExpect(status().isConflict());

        assertThat(recipe.getImage()).isSameAs(original);
        verifyNoInteractions(cloudinary, images);
        verify(recipes, never()).save(any(Recipe.class));
    }

    @Test
    void uploadResponseContainsOnlyImageIdAndUrl() throws Exception {
        recipeForCurrentUser(1L);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.upload(any(byte[].class), anyMap())).thenReturn(Map.of(
                "secure_url", "https://example.test/dish.jpg", "public_id", "private-identifier"));
        when(images.save(any(Image.class))).thenAnswer(invocation -> {
            Image saved = invocation.getArgument(0);
            saved.setId(99L);
            return saved;
        });

        mvc.perform(upload())
                .andExpect(status().isOk())
                .andExpect(content().json("""
                        {"id":99,"url":"https://example.test/dish.jpg"}
                        """, JsonCompareMode.STRICT));
    }

    @Test
    void ownerCanDeleteImage() throws Exception {
        attachImage(recipeForCurrentUser(1L));
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.destroy(eq("dish"), anyMap())).thenReturn(Map.of("result", "ok"));

        mvc.perform(deleteImage()).andExpect(status().isOk());
    }

    @ParameterizedTest
    @MethodSource("providerErrors")
    void uploadFailureDoesNotExposeProviderDetails(Exception failure) throws Exception {
        recipeForCurrentUser(1L);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.upload(any(byte[].class), anyMap())).thenThrow(failure);

        mvc.perform(upload()).andExpect(status().isInternalServerError()).andExpect(content().string(""));

        verifyNoInteractions(images);
    }

    @ParameterizedTest
    @MethodSource("incompleteUploadResponses")
    void incompleteUploadResponseDoesNotCreateAnImage(Map<String, String> response) throws Exception {
        recipeForCurrentUser(1L);
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.upload(any(byte[].class), anyMap())).thenReturn(response);
        when(uploader.destroy(eq("dish"), anyMap())).thenReturn(Map.of("result", "ok"));

        mvc.perform(upload()).andExpect(status().isInternalServerError()).andExpect(content().string(""));
        if (response != null && "dish".equals(response.get("public_id"))) {
            verify(uploader).destroy(eq("dish"), anyMap());
        } else {
            verify(uploader, never()).destroy(any(), anyMap());
        }

        verifyNoInteractions(images);
        verify(recipes, never()).save(any(Recipe.class));
    }

    private static Stream<Map<String, String>> incompleteUploadResponses() {
        return Stream.of(null, Map.of(), Map.of("public_id", "dish"),
                Map.of("public_id", " ", "secure_url", "https://example.test/dish.png"),
                Map.of("public_id", "dish", "secure_url", "http://example.test/dish.png"));
    }

    @ParameterizedTest
    @MethodSource("providerErrors")
    void deletionFailureDoesNotExposeProviderDetails(Exception failure) throws Exception {
        Recipe recipe = recipeForCurrentUser(1L);
        attachImage(recipe);
        Image original = recipe.getImage();
        when(cloudinary.uploader()).thenReturn(uploader);
        when(uploader.destroy(eq("dish"), anyMap())).thenThrow(failure);

        var response = mvc.perform(deleteImage())
                .andExpect(status().isBadGateway())
                .andExpect(content().string(""))
                .andReturn().getResponse();

        assertThat(String.valueOf(response.getErrorMessage())).doesNotContain(failure.getMessage());
        assertThat(recipe.getImage()).isSameAs(original);
        verify(recipes, never()).save(any(Recipe.class));
        verifyNoInteractions(images);
    }

    private static Stream<Exception> providerErrors() {
        return Stream.of(new IOException("internal provider details"),
                new IllegalStateException("internal SDK details"));
    }

    private RequestBuilder deleteImage() {
        return delete("/api/images/recipe/17").with(csrf().asHeader());
    }

    private RequestBuilder upload() {
        return uploadRequest().with(csrf().asHeader());
    }

    private MockHttpServletRequestBuilder uploadRequest() {
        return uploadRequest("image/png", PNG);
    }

    private MockHttpServletRequestBuilder uploadRequest(String contentType, byte[] bytes) {
        return multipart("/api/images/upload")
                .file(new MockMultipartFile("file", "dish.png", contentType, bytes))
                .param("recipeId", "17");
    }

    private Recipe recipeForCurrentUser(Long currentUserId) {
        when(users.getCurrentUser()).thenReturn(account(currentUserId));
        Recipe recipe = new Recipe();
        recipe.setId(17L);
        recipe.setCreatedBy(account(1L));
        when(recipes.findById(17L)).thenReturn(Optional.of(recipe));
        return recipe;
    }

    private User account(Long id) {
        User user = new User();
        user.setId(id);
        return user;
    }

    private void attachImage(Recipe recipe) {
        Image image = new Image();
        image.setPublicId("dish");
        image.setRecipe(recipe);
        recipe.setImage(image);
    }
}
