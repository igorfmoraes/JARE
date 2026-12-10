//! Noise reduction: smoothing the grainy speckle of brightness that high ISO
//! photos have, keeping edges.
//!
//! Brightness is smoothed by an edge-keeping filter that flattens everything
//! fainter than the noise level. Detail lowers that level, so fine texture
//! survives. Contrast gives back the parts of the smoothed-away texture that
//! clearly stand out of the noise.

use crate::adjustments::{Adjustments, fraction};
use crate::brightness::{add_to_every_channel, brightness_plane};
use crate::effect::Effect;
use crate::guided_filter::{REACH_IN_RADII, smoothed_keeping_edges};
use crate::placement::Placement;
use crate::working_image::WorkingImage;

/// The neighborhood that is smoothed, in pixels of the final image.
const RADIUS_IMAGE_PIXELS: f64 = 2.0;
/// The noise level flattened at amount 100 and detail 0.
const LARGEST_NOISE_LEVEL: f32 = 0.08;
/// How much detail 100 lowers the noise level.
const DETAIL_PROTECTION: f32 = 0.8;
/// Smoothed-away differences of this many noise levels and more are given back
/// in full at contrast 100; under half a level, not at all.
const CLEARLY_TEXTURE_IN_NOISE_LEVELS: f32 = 2.0;
const NOISE_IN_NOISE_LEVELS: f32 = 0.5;
/// In a preview reduced this much, brightness noise has already averaged out,
/// as it does when a photo is looked at whole, so smoothing it shows nothing.
const SMALLEST_VISIBLE_RADIUS_PIXELS: f64 = 0.75;

/// The Noise Reduction sliders.
pub struct NoiseReduction {
    noise_level: f32,
    contrast: f32,
}

impl NoiseReduction {
    /// The smoothing the sliders ask for, or `None` when the amount is zero.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Option<Self> {
        let amount = fraction(adjustments.noise_reduction_amount);
        let protection = 1.0 - DETAIL_PROTECTION * fraction(adjustments.noise_reduction_detail);
        (amount > 0.0).then_some(Self {
            noise_level: amount * LARGEST_NOISE_LEVEL * protection,
            contrast: fraction(adjustments.noise_reduction_contrast),
        })
    }

    /// How much a pixel's brightness changes, given how much smoothing would
    /// take away from it.
    fn change(&self, removed: f32) -> f32 {
        let start = self.noise_level * NOISE_IN_NOISE_LEVELS;
        let end = self.noise_level * CLEARLY_TEXTURE_IN_NOISE_LEVELS;
        let progress = ((removed.abs() - start) / (end - start)).clamp(0.0, 1.0);
        let given_back = removed * self.contrast * progress * progress * (3.0 - 2.0 * progress);
        given_back - removed
    }
}

impl Effect for NoiseReduction {
    fn apply(&self, pixels: &mut WorkingImage, placement: &Placement) {
        let radius = placement.in_output_pixels(RADIUS_IMAGE_PIXELS);
        if radius < SMALLEST_VISIBLE_RADIUS_PIXELS {
            return;
        }
        let brightness = brightness_plane(pixels);
        let smoothed = smoothed_keeping_edges(&brightness, radius, self.noise_level);
        let changes = brightness.combined(&smoothed, |level, smooth| self.change(level - smooth));
        add_to_every_channel(pixels, &changes);
    }

    fn reach_image_pixels(&self, _image_long_side_pixels: f64) -> f64 {
        RADIUS_IMAGE_PIXELS * REACH_IN_RADII
    }
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::effect::AppliesToLevels;
    use crate::protocol::Region;

    fn placement() -> Placement {
        Placement {
            region: Region {
                x_pixels: 0,
                y_pixels: 0,
                width_pixels: 60,
                height_pixels: 60,
            },
            image_size_pixels: (60, 60),
            output_size_pixels: (60, 60),
        }
    }

    /// Mid grey with speckles of ±4 levels, and a dark square, in the middle.
    fn noisy() -> RgbaImage {
        RgbaImage::from_fn(60, 60, |column, row| {
            let speckle = [124, 132][usize::from((column * 7 + row * 13) % 5 < 2)];
            let inside = (20..40).contains(&column) && (20..40).contains(&row);
            let level = [speckle, 40][usize::from(inside)];
            Rgba([level, level, level, 255])
        })
    }

    fn spread(pixels: &RgbaImage, columns: std::ops::Range<u32>) -> u8 {
        let levels: Vec<u8> = columns
            .map(|column| pixels.get_pixel(column, 10).0[0])
            .collect();
        levels.iter().max().unwrap() - levels.iter().min().unwrap()
    }

    #[test]
    fn speckles_are_smoothed_and_edges_kept() {
        let mut pixels = noisy();
        let adjustments = Adjustments {
            noise_reduction_amount: 100.0,
            ..Adjustments::default()
        };
        NoiseReduction::new(&adjustments)
            .unwrap()
            .apply_to_levels(&mut pixels, &placement());
        assert!(
            spread(&pixels, 5..15) < spread(&noisy(), 5..15) / 2,
            "{}",
            spread(&pixels, 5..15)
        );
        assert!(pixels.get_pixel(25, 30).0[0] < 50 && pixels.get_pixel(17, 30).0[0] > 110);
    }
}
