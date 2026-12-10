//! The pixels a render is developed in.
//!
//! Every channel, alpha too, is a 32-bit float: an sRGB-encoded fraction where
//! 0 is black and 1 is white, as an 8-bit level divided by 255. Nothing is
//! rounded or clipped between the steps of developing, so a step may push a
//! value past white and a later one bring it back. Only the finished render
//! is clipped, when it becomes levels for the screen or a file.

use image::{ImageBuffer, Rgb, Rgba32FImage, RgbaImage};

use crate::rows::for_each_row_together;
use crate::srgb;

/// A render being developed: red, green, blue and alpha as fractions.
pub type WorkingImage = Rgba32FImage;

/// An opaque image with 16 bits per channel.
pub type SixteenBitImage = ImageBuffer<Rgb<u16>, Vec<u16>>;

const SIXTEEN_BIT_MAXIMUM: f32 = 65_535.0;

/// The render as 8-bit levels, for the screen and for 8-bit files.
#[must_use]
pub fn eight_bit_levels(pixels: &WorkingImage) -> RgbaImage {
    let row_length = pixels.width() as usize * 4;
    let fractions = pixels.as_raw();
    let mut levels = vec![0; fractions.len()];
    for_each_row_together(&mut levels, row_length, |row, row_levels| {
        let row_fractions = &fractions[row * row_length..][..row_length];
        for (level, fraction) in row_levels.iter_mut().zip(row_fractions) {
            *level = srgb::fraction_to_level(*fraction);
        }
    });
    RgbaImage::from_raw(pixels.width(), pixels.height(), levels)
        .unwrap_or_else(|| RgbaImage::new(pixels.width(), pixels.height()))
}

/// The render as opaque 16-bit levels, for files that keep more than 8 bits.
#[must_use]
pub fn sixteen_bit_opaque_levels(pixels: &WorkingImage) -> SixteenBitImage {
    SixteenBitImage::from_fn(pixels.width(), pixels.height(), |column, row| {
        let [red, green, blue, _] = pixels.get_pixel(column, row).0;
        Rgb([red, green, blue].map(sixteen_bit_level))
    })
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the value is clamped to 0..=65535 before the conversion"
)]
fn sixteen_bit_level(fraction: f32) -> u16 {
    (fraction.clamp(0.0, 1.0) * SIXTEEN_BIT_MAXIMUM).round() as u16
}

/// Levels as a render to develop, for tests that think in 8-bit levels.
#[cfg(test)]
#[must_use]
pub fn from_levels(levels: &RgbaImage) -> WorkingImage {
    image::DynamicImage::ImageRgba8(levels.clone()).into_rgba32f()
}

#[cfg(test)]
mod tests {
    use image::Rgba;

    use super::*;

    #[test]
    fn levels_survive_the_round_trip() {
        let levels = RgbaImage::from_fn(5, 3, |column, row| {
            let level = u8::try_from(column * 50 + row).unwrap();
            Rgba([level, 255 - level, 7, 200])
        });
        assert_eq!(eight_bit_levels(&from_levels(&levels)), levels);
    }

    #[test]
    fn values_past_black_and_white_are_clipped_only_at_the_end() {
        let pixels = WorkingImage::from_pixel(1, 1, Rgba([1.4, -0.2, 0.5, 1.0]));
        assert_eq!(
            eight_bit_levels(&pixels).get_pixel(0, 0).0,
            [255, 0, 128, 255]
        );
        assert_eq!(
            sixteen_bit_opaque_levels(&pixels).get_pixel(0, 0).0,
            [65_535, 0, 32_768]
        );
    }
}
