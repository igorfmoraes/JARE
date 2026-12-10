//! Vignette: darkening or lightening the edges of the final, cropped image.

use crate::adjustments::{Adjustments, fraction};
use crate::effect::Effect;
use crate::placement::Placement;
use crate::rows::{for_each_pixel_together, update_color_channels};
use crate::srgb;
use crate::working_image::WorkingImage;

/// Where the fade is centered at midpoint 0, as a distance from the center
/// where 1 reaches the middle of each edge.
const NEAREST_MIDPOINT: f64 = 0.25;
/// How far the fade's center moves between midpoint 0 and 100.
const MIDPOINT_RANGE: f64 = 1.0;
/// The width of the fade at feather 0, and how much wider it gets at 100.
const HARDEST_FEATHER: f64 = 0.05;
const FEATHER_RANGE: f64 = 1.0;
/// How square the shape gets at roundness −100: the exponent of the
/// superellipse, which is an ellipse at 2.
const SQUAREST_EXPONENT_INCREASE: f64 = 6.0;
const ELLIPSE_EXPONENT: f64 = 2.0;

/// The Vignette sliders.
pub struct Vignette {
    amount: f32,
    midpoint: f64,
    feather: f64,
    roundness: f64,
}

impl Vignette {
    /// The change the sliders ask for, or `None` when the amount is zero.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Option<Self> {
        let amount = fraction(adjustments.vignette_amount);
        (amount != 0.0).then(|| Self {
            amount,
            midpoint: f64::from(fraction(adjustments.vignette_midpoint)),
            feather: f64::from(fraction(adjustments.vignette_feather)),
            roundness: f64::from(fraction(adjustments.vignette_roundness)),
        })
    }
}

impl Effect for Vignette {
    /// Darkens or lightens the edges of a render placed at `placement`, in
    /// light rather than in brightness, as a lens does.
    fn apply(&self, pixels: &mut WorkingImage, placement: &Placement) {
        let shape = Shape::new(self, placement.image_size_pixels);
        for_each_pixel_together(pixels, |column, row, pixel| {
            let weight = shape.weight(placement.image_position(column, row));
            update_color_channels(pixel, |level| self.shade(level, weight));
        });
    }
}

impl Vignette {
    #[allow(
        clippy::cast_possible_truncation,
        reason = "weights lie between 0 and 1"
    )]
    fn shade(&self, level: f32, weight: f64) -> f32 {
        let light = srgb::light_of(level);
        let strength = self.amount * weight as f32;
        let shaded = if strength < 0.0 {
            light * (1.0 + strength)
        } else {
            light + (1.0 - light) * strength
        };
        srgb::level_of(shaded)
    }
}

/// Where the vignette lies on the final image.
struct Shape {
    center: (f64, f64),
    half_axes: (f64, f64),
    /// The exponent of a superellipse, for shapes squarer than an ellipse.
    squareness_exponent: Option<f64>,
    fade_start: f64,
    fade_end: f64,
}

impl Shape {
    fn new(vignette: &Vignette, (width_pixels, height_pixels): (u32, u32)) -> Self {
        let half_size = (
            f64::from(width_pixels) / 2.0,
            f64::from(height_pixels) / 2.0,
        );
        let half_short_side = half_size.0.min(half_size.1);
        let circularity = vignette.roundness.max(0.0);
        let middle = NEAREST_MIDPOINT + vignette.midpoint * MIDPOINT_RANGE;
        let fade_width = HARDEST_FEATHER + vignette.feather * FEATHER_RANGE;
        Self {
            center: half_size,
            half_axes: (
                half_size.0 + (half_short_side - half_size.0) * circularity,
                half_size.1 + (half_short_side - half_size.1) * circularity,
            ),
            squareness_exponent: (vignette.roundness < 0.0)
                .then_some(ELLIPSE_EXPONENT - vignette.roundness * SQUAREST_EXPONENT_INCREASE),
            fade_start: (middle - fade_width / 2.0).max(0.0),
            fade_end: middle + fade_width / 2.0,
        }
    }

    /// 0 where the picture is untouched, rising smoothly to 1 at the edges.
    fn weight(&self, (left, top): (f64, f64)) -> f64 {
        let across = ((left - self.center.0) / self.half_axes.0).abs();
        let down = ((top - self.center.1) / self.half_axes.1).abs();
        smoothstep(self.fade_start, self.fade_end, self.distance(across, down))
    }

    /// How far a point is from the center, where 1 lies on the shape's outline.
    fn distance(&self, across: f64, down: f64) -> f64 {
        match self.squareness_exponent {
            None => across.hypot(down),
            Some(exponent) => (across.powf(exponent) + down.powf(exponent)).powf(exponent.recip()),
        }
    }
}

fn smoothstep(start: f64, end: f64, value: f64) -> f64 {
    let progress = ((value - start) / (end - start)).clamp(0.0, 1.0);
    progress * progress * (3.0 - 2.0 * progress)
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::effect::AppliesToLevels;
    use crate::protocol::Region;

    fn after(adjustments: Adjustments) -> RgbaImage {
        let mut pixels = RgbaImage::from_pixel(200, 100, Rgba([128, 128, 128, 255]));
        let placement = Placement {
            region: Region {
                x_pixels: 0,
                y_pixels: 0,
                width_pixels: 200,
                height_pixels: 100,
            },
            image_size_pixels: (200, 100),
            output_size_pixels: (200, 100),
        };
        Vignette::new(&adjustments)
            .unwrap()
            .apply_to_levels(&mut pixels, &placement);
        pixels
    }

    #[test]
    fn a_negative_amount_darkens_the_corners_and_spares_the_center() {
        let shaded = after(Adjustments {
            vignette_amount: -80.0,
            ..Adjustments::default()
        });
        assert_eq!(shaded.get_pixel(100, 50).0[0], 128);
        assert!(
            shaded.get_pixel(0, 0).0[0] < 70,
            "corner: {:?}",
            shaded.get_pixel(0, 0)
        );
    }

    #[test]
    fn a_positive_amount_lightens_the_corners() {
        let lightened = after(Adjustments {
            vignette_amount: 80.0,
            ..Adjustments::default()
        });
        assert!(lightened.get_pixel(199, 99).0[0] > 200);
    }

    #[test]
    fn a_round_vignette_reaches_further_along_the_long_side() {
        let round = after(Adjustments {
            vignette_amount: -100.0,
            vignette_roundness: 100.0,
            ..Adjustments::default()
        });
        let oval = after(Adjustments {
            vignette_amount: -100.0,
            ..Adjustments::default()
        });
        assert!(round.get_pixel(30, 50).0[0] < oval.get_pixel(30, 50).0[0]);
    }
}
