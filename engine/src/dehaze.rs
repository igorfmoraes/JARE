//! Dehaze: cutting through haze and fog, or adding them.
//!
//! Haze lifts the darkest channel of every color towards white, and does so
//! over whole areas. Its thickness is estimated from a blurred copy of each
//! pixel's darkest channel, the dark channel prior of He, Sun and Tang. Where
//! the haze is thick, colors are pushed away from white to undo it.

use crate::adjustments::{Adjustments, fraction};
use crate::box_blur::Plane;
use crate::effect::Effect;
use crate::placement::Placement;
use crate::rows::{for_each_pixel_together, update_color_channels};
use crate::working_image::WorkingImage;

/// The blur that estimates haze, as a share of the final image's longer side.
const HAZE_RADIUS_SHARE: f64 = 0.02;
/// How many blur radii away a pixel still noticeably affects another.
const BLUR_REACH_IN_RADII: f64 = 3.0;
/// How much of the estimated haze +100 removes.
const MAXIMUM_REMOVAL: f32 = 0.85;
/// The least light let through, so the thickest haze is never divided by zero.
const MINIMUM_TRANSMISSION: f32 = 0.15;
/// How much white haze −100 lays over the picture.
const MAXIMUM_ADDED_HAZE: f32 = 0.6;

/// The Dehaze slider, as a fraction from −1 to +1.
pub struct Dehaze {
    amount: f32,
}

impl Dehaze {
    /// The change the slider asks for, or `None` at zero.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Option<Self> {
        let amount = fraction(adjustments.dehaze);
        (amount != 0.0).then_some(Self { amount })
    }
}

impl Effect for Dehaze {
    /// Removes or adds haze in a render placed at `placement`.
    fn apply(&self, pixels: &mut WorkingImage, placement: &Placement) {
        if self.amount < 0.0 {
            self.add_haze(pixels);
            return;
        }
        let radius =
            placement.in_output_pixels(placement.image_long_side_pixels() * HAZE_RADIUS_SHARE);
        let haze = darkest_channel_plane(pixels).blurred(radius.max(1.0));
        let removal = self.amount * MAXIMUM_REMOVAL;
        update_channels(pixels, |level, index| {
            let transmission = (1.0 - removal * haze.values[index]).max(MINIMUM_TRANSMISSION);
            1.0 - (1.0 - level) / transmission
        });
    }

    fn reach_image_pixels(&self, image_long_side_pixels: f64) -> f64 {
        if self.amount < 0.0 {
            return 0.0;
        }
        image_long_side_pixels * HAZE_RADIUS_SHARE * BLUR_REACH_IN_RADII
    }
}

impl Dehaze {
    /// Lays an even white haze over the picture.
    fn add_haze(&self, pixels: &mut WorkingImage) {
        let transmission = 1.0 + self.amount * MAXIMUM_ADDED_HAZE;
        update_channels(pixels, |level, _| {
            level * transmission + (1.0 - transmission)
        });
    }
}

/// The darkest channel of every pixel, between black and white: haze is never
/// thinner than none, nor thicker than all.
fn darkest_channel_plane(pixels: &WorkingImage) -> Plane {
    Plane::from_pixels(pixels, |[red, green, blue, _]| {
        red.min(green).min(blue).clamp(0.0, 1.0)
    })
}

/// Replaces every color channel by `update(level, pixel index)`.
fn update_channels(pixels: &mut WorkingImage, update: impl Fn(f32, usize) -> f32 + Sync) {
    let width = pixels.width() as usize;
    for_each_pixel_together(pixels, |column, row, pixel| {
        let index = row as usize * width + column as usize;
        update_color_channels(pixel, |level| update(level, index));
    });
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::effect::AppliesToLevels;
    use crate::protocol::Region;

    fn hazy_blue() -> RgbaImage {
        RgbaImage::from_pixel(50, 50, Rgba([170, 185, 215, 255]))
    }

    fn after(dehaze: f32) -> [u8; 4] {
        let mut pixels = hazy_blue();
        let placement = Placement {
            region: Region {
                x_pixels: 0,
                y_pixels: 0,
                width_pixels: 50,
                height_pixels: 50,
            },
            image_size_pixels: (50, 50),
            output_size_pixels: (50, 50),
        };
        let adjustments = Adjustments {
            dehaze,
            ..Adjustments::default()
        };
        Dehaze::new(&adjustments)
            .unwrap()
            .apply_to_levels(&mut pixels, &placement);
        pixels.get_pixel(25, 25).0
    }

    #[test]
    fn dehazing_deepens_a_hazy_color() {
        let [red, green, blue, alpha] = after(100.0);
        assert!(red < 170 && blue < 215, "got {:?}", [red, green, blue]);
        assert!(
            blue - red > 215 - 170,
            "the color should get stronger: {:?}",
            [red, green, blue]
        );
        assert_eq!(alpha, 255);
    }

    #[test]
    fn negative_dehaze_adds_white_haze() {
        let [red, _, blue, _] = after(-100.0);
        assert!(red > 170 && blue > 215 && blue - red < 215 - 170);
    }
}
