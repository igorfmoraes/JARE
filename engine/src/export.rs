//! Encodes a developed photo as an image file, for [`Command::ExportImage`].
//!
//! [`Command::ExportImage`]: crate::protocol::Command::ExportImage

use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::codecs::tiff::TiffEncoder;
use image::codecs::webp::WebPEncoder;
use image::{DynamicImage, ImageEncoder, ImageResult};

use crate::protocol::ExportFormat;
use crate::working_image::{WorkingImage, eight_bit_levels, sixteen_bit_opaque_levels};

/// The lowest JPEG quality the encoder accepts.
const LOWEST_QUALITY_PERCENT: u8 = 1;
/// The highest JPEG quality, at which the file is largest.
const HIGHEST_QUALITY_PERCENT: u8 = 100;

/// Encodes `pixels` in `format`, in memory, so a failure never leaves a
/// half-written file behind. Photos are opaque, so the alpha channel is
/// dropped. TIFF keeps 16 bits per channel, for further editing elsewhere; the
/// others have 8. `quality_percent` only matters for JPEG; the others are lossless.
///
/// # Errors
///
/// Returns an error when the encoder rejects the image.
pub fn encode(
    pixels: &WorkingImage,
    format: ExportFormat,
    quality_percent: u8,
) -> ImageResult<Vec<u8>> {
    let opaque = match format {
        ExportFormat::Tiff => DynamicImage::ImageRgb16(sixteen_bit_opaque_levels(pixels)),
        _ => {
            DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(eight_bit_levels(pixels)).into_rgb8())
        }
    };
    let mut file_bytes = Cursor::new(Vec::new());
    match format {
        ExportFormat::Jpeg => {
            let quality_percent =
                quality_percent.clamp(LOWEST_QUALITY_PERCENT, HIGHEST_QUALITY_PERCENT);
            write_with(
                JpegEncoder::new_with_quality(&mut file_bytes, quality_percent),
                &opaque,
            )?;
        }
        ExportFormat::Png => write_with(PngEncoder::new(&mut file_bytes), &opaque)?,
        ExportFormat::Tiff => write_with(TiffEncoder::new(&mut file_bytes), &opaque)?,
        ExportFormat::Webp => write_with(WebPEncoder::new_lossless(&mut file_bytes), &opaque)?,
    }
    Ok(file_bytes.into_inner())
}

fn write_with(encoder: impl ImageEncoder, opaque: &DynamicImage) -> ImageResult<()> {
    opaque.write_with_encoder(encoder)
}

#[cfg(test)]
mod tests {
    use image::{ImageFormat, Rgba, RgbaImage};

    use super::*;
    use crate::working_image::from_levels;

    fn checker() -> RgbaImage {
        RgbaImage::from_fn(64, 48, |x_pixels, y_pixels| {
            let level = [30, 220][usize::from((x_pixels / 8 + y_pixels / 8) % 2 == 1)];
            Rgba([level, level / 2, 255 - level, 255])
        })
    }

    #[test]
    fn every_format_decodes_back_to_the_same_size() {
        let formats = [
            (ExportFormat::Jpeg, ImageFormat::Jpeg),
            (ExportFormat::Png, ImageFormat::Png),
            (ExportFormat::Tiff, ImageFormat::Tiff),
            (ExportFormat::Webp, ImageFormat::WebP),
        ];
        for (format, image_format) in formats {
            let encoded = encode(&from_levels(&checker()), format, 90).unwrap();
            let decoded = image::load_from_memory_with_format(&encoded, image_format).unwrap();
            assert_eq!((decoded.width(), decoded.height()), (64, 48), "{format:?}");
        }
    }

    #[test]
    fn lossless_formats_keep_every_pixel() {
        let original = checker();
        for format in [ExportFormat::Png, ExportFormat::Tiff, ExportFormat::Webp] {
            let encoded = encode(&from_levels(&original), format, 90).unwrap();
            let decoded = image::load_from_memory(&encoded).unwrap();
            assert_eq!(decoded.into_rgba8(), original, "{format:?}");
        }
    }

    #[test]
    fn tiff_keeps_levels_finer_than_eight_bits() {
        let between_levels = WorkingImage::from_pixel(4, 4, Rgba([0.501, 0.25, 0.75, 1.0]));
        let encoded = encode(&between_levels, ExportFormat::Tiff, 90).unwrap();
        let decoded = image::load_from_memory(&encoded).unwrap();
        assert_eq!(decoded.color(), image::ColorType::Rgb16);
        assert_eq!(decoded.into_rgb16().get_pixel(0, 0).0[0], 32_833);
    }

    #[test]
    fn lower_jpeg_quality_makes_smaller_files() {
        let checker = from_levels(&checker());
        let small = encode(&checker, ExportFormat::Jpeg, 20).unwrap().len();
        let large = encode(&checker, ExportFormat::Jpeg, 100).unwrap().len();
        assert!(small < large, "{small} bytes at 20%, {large} at 100%");
    }
}
