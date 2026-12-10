//! Grain: the speckle of film.
//!
//! The grain is smooth random noise laid on the final image, so it stays in
//! place when the view is zoomed or panned. A rougher grain mixes in a finer,
//! less regular layer. In a preview where one pixel covers several grains, the
//! grains average out, so the grain is drawn fainter there, as it would look.

use crate::adjustments::{Adjustments, fraction};
use crate::effect::Effect;
use crate::placement::Placement;
use crate::rows::{for_each_pixel_together, update_color_channels};
use crate::srgb;
use crate::working_image::WorkingImage;

/// The size of the finest grain, in pixels of the final image.
const SMALLEST_GRAIN_PIXELS: f64 = 0.75;
/// How much larger the grain gets at size 100.
const GRAIN_SIZE_RANGE_PIXELS: f64 = 3.0;
/// How far grain moves a level at amount 100, before fading in shadows and highlights.
const STRONGEST_GRAIN: f32 = 0.12;
/// The share of the rough layer at roughness 100.
const ROUGH_LAYER_SHARE: f64 = 0.5;
/// Grain fades towards black and white, but never below this share.
const EXTREME_TONE_SHARE: f32 = 0.25;

/// The Grain sliders.
pub struct Grain {
    strength: f32,
    size_pixels: f64,
    roughness: f64,
}

impl Grain {
    /// The grain the sliders ask for, or `None` when the amount is zero.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Option<Self> {
        let amount = fraction(adjustments.grain_amount);
        (amount > 0.0).then(|| Self {
            strength: amount * STRONGEST_GRAIN,
            size_pixels: SMALLEST_GRAIN_PIXELS
                + f64::from(fraction(adjustments.grain_size)) * GRAIN_SIZE_RANGE_PIXELS,
            roughness: f64::from(fraction(adjustments.grain_roughness)),
        })
    }
}

impl Effect for Grain {
    /// Lays the grain on a render placed at `placement`.
    #[allow(
        clippy::cast_possible_truncation,
        reason = "the fading factor lies between 0 and 1"
    )]
    fn apply(&self, pixels: &mut WorkingImage, placement: &Placement) {
        let visibility =
            (self.size_pixels / placement.image_pixels_per_output_pixel()).min(1.0) as f32;
        for_each_pixel_together(pixels, |column, row, pixel| {
            let speck = self.speck(placement.image_position(column, row)) * visibility;
            let change = speck * tone_share([pixel[0], pixel[1], pixel[2]]);
            update_color_channels(pixel, |level| level + change);
        });
    }
}

impl Grain {
    /// The grain at a point of the final image, from −strength to +strength.
    #[allow(
        clippy::cast_possible_truncation,
        reason = "noise lies between 0 and 1"
    )]
    fn speck(&self, (left, top): (f64, f64)) -> f32 {
        let (across, down) = (left / self.size_pixels, top / self.size_pixels);
        let smooth = value_noise(across, down);
        // The rough layer is offset so its grains do not line up with the smooth ones.
        let rough = value_noise(2.0 * across + 17.3, 2.0 * down + 5.9);
        let rough_share = self.roughness * ROUGH_LAYER_SHARE;
        let noise = smooth * (1.0 - rough_share) + rough * rough_share;
        (noise as f32 * 2.0 - 1.0) * self.strength
    }
}

/// How much of the grain shows on a color: all of it in the middle tones,
/// less towards black and white, where film grain is less visible.
fn tone_share(levels: [f32; 3]) -> f32 {
    let brightness = srgb::luminance(levels).clamp(0.0, 1.0);
    EXTREME_TONE_SHARE + (1.0 - EXTREME_TONE_SHARE) * 4.0 * brightness * (1.0 - brightness)
}

/// Random values on a grid of whole numbers, blended smoothly in between.
#[allow(
    clippy::cast_possible_truncation,
    reason = "grid positions of previews are far within i64"
)]
fn value_noise(across: f64, down: f64) -> f64 {
    let (column, row) = (across.floor(), down.floor());
    let (column_weight, row_weight) = (smooth(across - column), smooth(down - row));
    let (column, row) = (column as i64, row as i64);
    let top = lerp(
        random_at(column, row),
        random_at(column + 1, row),
        column_weight,
    );
    let bottom = lerp(
        random_at(column, row + 1),
        random_at(column + 1, row + 1),
        column_weight,
    );
    lerp(top, bottom, row_weight)
}

fn smooth(progress: f64) -> f64 {
    progress * progress * (3.0 - 2.0 * progress)
}

fn lerp(start: f64, end: f64, progress: f64) -> f64 {
    start + (end - start) * progress
}

/// A random value from 0 to 1 that is always the same for the same point:
/// the `SplitMix64` mixing function applied to the point.
#[allow(
    clippy::cast_precision_loss,
    reason = "53 bits are kept, which f64 holds exactly"
)]
fn random_at(column: i64, row: i64) -> f64 {
    let mut mixed = column.cast_unsigned().wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ row.cast_unsigned().wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
    mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    mixed ^= mixed >> 31;
    (mixed >> 11) as f64 / (1_u64 << 53) as f64
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::effect::AppliesToLevels;
    use crate::protocol::Region;

    fn placement(region: Region, output_size_pixels: (u32, u32)) -> Placement {
        Placement {
            region,
            image_size_pixels: (400, 400),
            output_size_pixels,
        }
    }

    fn region(x_pixels: u32, y_pixels: u32, size_pixels: u32) -> Region {
        Region {
            x_pixels,
            y_pixels,
            width_pixels: size_pixels,
            height_pixels: size_pixels,
        }
    }

    fn grainy(placement: &Placement) -> RgbaImage {
        let (width, height) = placement.output_size_pixels;
        let mut pixels = RgbaImage::from_pixel(width, height, Rgba([128, 128, 128, 255]));
        let adjustments = Adjustments {
            grain_amount: 100.0,
            ..Adjustments::default()
        };
        Grain::new(&adjustments)
            .unwrap()
            .apply_to_levels(&mut pixels, placement);
        pixels
    }

    fn spread(pixels: &RgbaImage) -> u8 {
        let levels: Vec<u8> = pixels.pixels().map(|pixel| pixel.0[0]).collect();
        levels.iter().max().unwrap() - levels.iter().min().unwrap()
    }

    #[test]
    fn grain_speckles_a_flat_grey() {
        assert!(spread(&grainy(&placement(region(0, 0, 400), (400, 400)))) > 20);
    }

    #[test]
    fn grain_stays_in_place_on_the_image() {
        let whole = grainy(&placement(region(0, 0, 400), (400, 400)));
        let part = grainy(&placement(region(100, 50, 20), (20, 20)));
        assert_eq!(part.get_pixel(3, 4), whole.get_pixel(103, 54));
    }

    #[test]
    fn grain_is_fainter_where_it_averages_out() {
        let full_size = spread(&grainy(&placement(region(0, 0, 400), (400, 400))));
        let reduced = spread(&grainy(&placement(region(0, 0, 400), (40, 40))));
        assert!(
            reduced < full_size,
            "reduced {reduced}, full size {full_size}"
        );
    }

    #[test]
    fn the_same_point_always_gets_the_same_random_value() {
        assert_eq!(random_at(12, -7).to_bits(), random_at(12, -7).to_bits());
        assert!((0.0..1.0).contains(&random_at(-3, 99)));
        assert_ne!(random_at(0, 1).to_bits(), random_at(1, 0).to_bits());
    }
}
