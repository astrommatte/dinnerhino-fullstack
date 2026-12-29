package com.astrom.dinnerihno.image;

import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import javax.imageio.ImageIO;
import javax.imageio.ImageReadParam;
import javax.imageio.ImageReader;
import javax.imageio.stream.MemoryCacheImageInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;

final class ImageUploadValidator {
    private static final int MAX_BYTES = 2 * 1024 * 1024;
    private static final int MAX_SIDE = 8192;
    private static final int MAX_PIXELS = 16_000_000;

    private ImageUploadValidator() {
    }

    static byte[] readValidated(MultipartFile file) throws IOException {
        if (file == null || file.isEmpty()) {
            throw invalidImage();
        }
        checkSize(file.getSize());
        byte[] bytes;
        try (InputStream input = file.getInputStream()) {
            bytes = input.readNBytes(MAX_BYTES + 1);
        }
        checkSize(bytes.length);

        ByteBuffer data = ByteBuffer.wrap(bytes);
        String type = file.getContentType();
        if ("image/jpeg".equalsIgnoreCase(type) && bytes.length >= 2 && data.getShort(0) == (short) 0xffd8) {
            require(data.getShort(bytes.length - 2) == (short) 0xffd9);
            decode(bytes, "JPEG");
        } else if ("image/png".equalsIgnoreCase(type) && bytes.length >= 8 && data.getLong(0) == 0x89504e470d0a1a0aL) {
            checkPngChunks(data);
            decode(bytes, "PNG");
        } else if ("image/webp".equalsIgnoreCase(type) && bytes.length >= 12
                && tag(data, 0).equals("RIFF") && tag(data, 8).equals("WEBP")) {
            checkWebP(data.order(ByteOrder.LITTLE_ENDIAN));
        } else {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Unsupported image type");
        }
        return bytes;
    }

    private static void checkSize(long size) {
        if (size > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "Image exceeds 2 MiB");
        }
        require(size > 0);
    }

    private static void checkDimensions(int width, int height) {
        require(width > 0 && width <= MAX_SIDE && height > 0 && height <= MAX_SIDE
                && (long) width * height <= MAX_PIXELS);
    }

    private static void decode(byte[] bytes, String format) {
        ImageReader reader = ImageIO.getImageReadersByFormatName(format).next();
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            reader.setInput(input, true, true);
            reader.addIIOReadWarningListener((source, warning) -> {
                throw invalidImage();
            });
            int width = reader.getWidth(0);
            int height = reader.getHeight(0);
            checkDimensions(width, height);

            // Begränsa minnet för den avkodade bilden till högst 1024 pixlar per sida.
            ImageReadParam params = reader.getDefaultReadParam();
            int step = (Math.max(width, height) + 1023) / 1024;
            params.setSourceSubsampling(step, step, 0, 0);
            reader.read(0, params);
        } catch (IOException | RuntimeException e) {
            throw invalidImage();
        } finally {
            reader.dispose();
        }
    }

    private static void checkPngChunks(ByteBuffer data) {
        data.position(8);
        CRC32 crc = new CRC32();
        while (data.remaining() >= 12) {
            int length = data.getInt();
            require(length >= 0 && length <= data.remaining() - 8);
            int start = data.position();
            crc.reset();
            crc.update(data.array(), start, length + 4);
            data.position(start + length + 4);
            require(data.getInt() == (int) crc.getValue());
            String type = tag(data, start);
            require(!type.equals("acTL"));
            if (type.equals("IEND")) {
                require(length == 0 && !data.hasRemaining());
                return;
            }
        }
        throw invalidImage();
    }

    // JDK saknar WebP-avkodare. Kontrollera RIFF-strukturen och bildhuvudet för stillbilder.
    private static void checkWebP(ByteBuffer data) {
        require(data.getInt(4) == data.limit() - 8);
        data.position(12);
        int canvasWidth = 0;
        int canvasHeight = 0;
        boolean foundImage = false;
        while (data.hasRemaining()) {
            require(data.remaining() >= 8);
            String type = tag(data, data.position());
            int length = data.getInt(data.position() + 4);
            int start = data.position() + 8;
            require(length >= 0 && length <= data.limit() - start);
            data.position(start + length);
            if (length % 2 != 0) {
                require(data.hasRemaining() && data.get() == 0);
            }

            if (type.equals("VP8X")) {
                require(start == 20 && length == 10 && (data.getInt(start) & ~0x3c) == 0);
                canvasWidth = unsigned24(data, start + 4) + 1;
                canvasHeight = unsigned24(data, start + 7) + 1;
                checkDimensions(canvasWidth, canvasHeight);
            } else if (type.equals("VP8 ") || type.equals("VP8L")) {
                require(!foundImage);
                int width;
                int height;
                if (type.equals("VP8 ")) {
                    require(length > 10 && unsigned24(data, start + 3) == 0x2a019d);
                    int frame = unsigned24(data, start);
                    int partitionLength = frame >>> 5;
                    require((frame & 0x19) == 0x10 && partitionLength > 0 && partitionLength < length - 10);
                    width = data.getShort(start + 6) & 0x3fff;
                    height = data.getShort(start + 8) & 0x3fff;
                } else {
                    require(length > 5 && data.get(start) == 0x2f);
                    int header = data.getInt(start + 1);
                    require((header >>> 29) == 0);
                    width = (header & 0x3fff) + 1;
                    height = ((header >>> 14) & 0x3fff) + 1;
                }
                checkDimensions(width, height);
                require(canvasWidth == 0 || (width == canvasWidth && height == canvasHeight));
                foundImage = true;
            } else {
                require(canvasWidth != 0 && !type.equals("ANIM") && !type.equals("ANMF"));
            }
        }
        require(foundImage);
    }

    private static String tag(ByteBuffer data, int offset) {
        return new String(data.array(), offset, 4, StandardCharsets.US_ASCII);
    }

    private static int unsigned24(ByteBuffer data, int offset) {
        return Short.toUnsignedInt(data.getShort(offset)) | (Byte.toUnsignedInt(data.get(offset + 2)) << 16);
    }

    private static void require(boolean valid) {
        if (!valid) {
            throw invalidImage();
        }
    }

    private static ResponseStatusException invalidImage() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid image");
    }
}
