//! Sharpening: an unsharp mask on brightness.
//!
//! Every pixel's difference from a slightly blurred copy is the detail an edge
//! has; adding more of it back makes edges crisper. Faint differences, below the
//! threshold, are taken as noise and left alone, and large ones are held back
//! so bright and dark halos do not appear along strong edges.

use crate::adjustments::{Adjustments, fraction};
use crate::brightness::{add_to_every_channel, brightness_plane};
use crate::effect::Effect;
use crate::placement::Placement;
use crate::working_image::WorkingImage;

const STRONGEST_SHARPENING: f32 = 1.0;
/// The most a pixel may change at detail 0, and how much more at detail 100.
const TIGHTEST_HALO_LIMIT: f32 = 0.02;
const HALO_LIMIT_RANGE: f32 = 0.3;
/// The faintest detail sharpened at threshold 100.
const LARGEST_THRESHOLD: f32 = 0.04;
/// Radii smaller than this, in output pixels, make no visible difference: the
/// preview is too reduced for sharpening to show, as in other raw editors.
const SMALLEST_VISIBLE_RADIUS_PIXELS: f64 = 0.3;
const BLUR_REACH_IN_RADII: f64 = 3.0;

/// The Sharpening sliders.
pub struct Sharpening {
    strength: f32,
    radius_image_pixels: f64,
    halo_limit: f32,
    threshold: f32,
}

impl Sharpening {
    /// The sharpening the sliders ask for, or `None` when the amount is zero.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Option<Self> {
        let amount = fraction(adjustments.sharpening_amount);
        (amount > 0.0).then_some(Self {
            strength: amount * STRONGEST_SHARPENING,
            radius_image_pixels: f64::from(adjustments.sharpening_radius),
            halo_limit: TIGHTEST_HALO_LIMIT
                + fraction(adjustments.sharpening_detail) * HALO_LIMIT_RANGE,
            threshold: fraction(adjustments.sharpening_threshold) * LARGEST_THRESHOLD,
        })
    }

    /// How much brighter a pixel becomes, given how much brighter it is than
    /// its blurred surroundings.
    fn change(&self, detail: f32) -> f32 {
        let beyond_threshold = (detail.abs() - self.threshold).max(0.0).copysign(detail);
        let sharpened = beyond_threshold * self.strength;
        sharpened / (1.0 + sharpened.abs() / self.halo_limit)
    }
}

impl Effect for Sharpening {
    fn apply(&self, pixels: &mut WorkingImage, placement: &Placement) {
        let radius = placement.in_output_pixels(self.radius_image_pixels);
        if radius < SMALLEST_VISIBLE_RADIUS_PIXELS {
            return;
        }
        let brightness = brightness_plane(pixels);
        let surroundings = brightness.blurred(radius);
        let changes = brightness.combined(&surroundings, |level, surrounding| {
            self.change(level - surrounding)
        });
        add_to_every_channel(pixels, &changes);
    }

    fn reach_image_pixels(&self, _image_long_side_pixels: f64) -> f64 {
        self.radius_image_pixels * BLUR_REACH_IN_RADII
    }
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::effect::AppliesToLevels;
    use crate::protocol::Region;

    fn full_size(
        width_pixels: u32,
        height_pixels: u32,
        image_size_pixels: (u32, u32),
    ) -> Placement {
        let region = Region {
            x_pixels: 0,
            y_pixels: 0,
            width_pixels: image_size_pixels.0,
            height_pixels: image_size_pixels.1,
        };
        Placement {
            region,
            image_size_pixels,
            output_size_pixels: (width_pixels, height_pixels),
        }
    }

    /// Dark on the left half, light on the right, with faint ripples on top.
    fn edge() -> RgbaImage {
        RgbaImage::from_fn(40, 10, |column, _| {
            let level = [90, 160][usize::from(column >= 20)] + u8::from(column % 2 == 0);
            Rgba([level, level, level, 255])
        })
    }

    fn sharpened(adjustments: &Adjustments, placement: &Placement) -> RgbaImage {
        let mut pixels = edge();
        Sharpening::new(adjustments)
            .unwrap()
            .apply_to_levels(&mut pixels, placement);
        pixels
    }

    fn sharpening(threshold: f32) -> Adjustments {
        Adjustments {
            sharpening_amount: 100.0,
            sharpening_threshold: threshold,
            ..Adjustments::default()
        }
    }

    #[test]
    fn edges_get_crisper() {
        let crisper = sharpened(&sharpening(0.0), &full_size(40, 10, (40, 10)));
        assert!(crisper.get_pixel(19, 5).0[0] < 90 && crisper.get_pixel(20, 5).0[0] > 160);
    }

    #[test]
    fn the_threshold_spares_faint_ripples() {
        let crisper = sharpened(&sharpening(100.0), &full_size(40, 10, (40, 10)));
        assert_eq!(crisper.get_pixel(6, 5), edge().get_pixel(6, 5));
    }

    #[test]
    fn a_much_reduced_preview_is_not_sharpened() {
        let reduced = sharpened(&sharpening(0.0), &full_size(40, 10, (400, 100)));
        assert_eq!(reduced, edge());
    }
}
