//! Texture and clarity: contrast between a pixel and its surroundings.
//!
//! Both compare each pixel's brightness with its surroundings and strengthen,
//! or soften, the difference. Texture looks at a small neighborhood, so it acts
//! on fine detail such as skin, bark or fabric. Clarity looks at a large one,
//! so it acts on larger shapes, and only in the middle tones, so shadows and
//! highlights do not clip. Clarity's surroundings are smoothed keeping edges,
//! so strong edges, which already stand out, get no dark or light halo.

use crate::adjustments::{Adjustments, fraction};
use crate::box_blur::Plane;
use crate::brightness::{add_to_every_channel, brightness_plane};
use crate::effect::Effect;
use crate::guided_filter::{self, smoothed_keeping_edges};
use crate::placement::Placement;
use crate::rows::for_each_row_together;
use crate::working_image::WorkingImage;

/// Clarity's neighborhood, as a share of the final image's longer side.
const CLARITY_RADIUS_SHARE: f64 = 0.01;
/// Texture's neighborhood, as a share of the final image's longer side.
const TEXTURE_RADIUS_SHARE: f64 = 0.0008;
/// How many blur radii away a pixel still noticeably affects another.
const BLUR_REACH_IN_RADII: f64 = 3.0;
/// Brightness differences beyond this count as edges, which clarity leaves alone.
const CLARITY_EDGE_LEVEL: f32 = 0.06;
const CLARITY_STRENGTH: f32 = 1.2;
const TEXTURE_STRENGTH: f32 = 1.5;
/// Neighborhoods smaller than this, in output pixels, have no visible effect.
const SMALLEST_VISIBLE_RADIUS_PIXELS: f64 = 0.4;

/// How strongly detail is changed on a pixel of a given brightness.
type Strength<'strength> = dyn Fn(f32) -> f32 + Sync + 'strength;

/// The Texture and Clarity sliders, as fractions from −1 to +1.
pub struct LocalContrast {
    texture: f32,
    clarity: f32,
}

impl LocalContrast {
    /// The change the sliders ask for, or `None` when both are at zero.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Option<Self> {
        let local_contrast = Self {
            texture: fraction(adjustments.texture),
            clarity: fraction(adjustments.clarity),
        };
        (local_contrast.texture != 0.0 || local_contrast.clarity != 0.0).then_some(local_contrast)
    }
}

impl Effect for LocalContrast {
    /// Changes the contrast of detail in a render placed at `placement`.
    fn apply(&self, pixels: &mut WorkingImage, placement: &Placement) {
        let brightness = brightness_plane(pixels);
        let mut changes = brightness.filled(0.0);
        let texture_strength = |_| self.texture * TEXTURE_STRENGTH;
        let clarity_strength = |level| self.clarity * CLARITY_STRENGTH * midtone_weight(level);
        if let Some(surroundings) = self.texture_surroundings(&brightness, placement) {
            add_detail(&mut changes, &brightness, &surroundings, &texture_strength);
        }
        if let Some(surroundings) = self.clarity_surroundings(&brightness, placement) {
            add_detail(&mut changes, &brightness, &surroundings, &clarity_strength);
        }
        add_to_every_channel(pixels, &changes);
    }

    fn reach_image_pixels(&self, image_long_side_pixels: f64) -> f64 {
        let texture_reach = TEXTURE_RADIUS_SHARE * BLUR_REACH_IN_RADII;
        let clarity_reach = CLARITY_RADIUS_SHARE * guided_filter::REACH_IN_RADII;
        let reach_share = match (self.texture != 0.0, self.clarity != 0.0) {
            (_, true) => clarity_reach.max(texture_reach),
            (true, false) => texture_reach,
            (false, false) => 0.0,
        };
        image_long_side_pixels * reach_share
    }
}

impl LocalContrast {
    fn texture_surroundings(&self, brightness: &Plane, placement: &Placement) -> Option<Plane> {
        let radius = visible_radius(placement, TEXTURE_RADIUS_SHARE)?;
        (self.texture != 0.0).then(|| brightness.blurred(radius))
    }

    fn clarity_surroundings(&self, brightness: &Plane, placement: &Placement) -> Option<Plane> {
        let radius = visible_radius(placement, CLARITY_RADIUS_SHARE)?;
        (self.clarity != 0.0)
            .then(|| smoothed_keeping_edges(brightness, radius, CLARITY_EDGE_LEVEL))
    }
}

/// A neighborhood of `radius_share` of the image, in output pixels, when it is
/// large enough to make a visible difference.
fn visible_radius(placement: &Placement, radius_share: f64) -> Option<f64> {
    let radius = placement.in_output_pixels(placement.image_long_side_pixels() * radius_share);
    (radius >= SMALLEST_VISIBLE_RADIUS_PIXELS).then_some(radius)
}

/// Adds to `changes` the difference between each pixel and its surroundings,
/// weighted by `strength` of the pixel's brightness.
fn add_detail(
    changes: &mut Plane,
    brightness: &Plane,
    surroundings: &Plane,
    strength: &Strength<'_>,
) {
    let width = brightness.width;
    for_each_row_together(&mut changes.values, width, |row, row_changes| {
        let levels = &brightness.values[row * width..][..width];
        let surrounding_levels = &surroundings.values[row * width..][..width];
        add_row_detail(row_changes, levels, surrounding_levels, strength);
    });
}

fn add_row_detail(
    changes: &mut [f32],
    levels: &[f32],
    surrounding_levels: &[f32],
    strength: &Strength<'_>,
) {
    for ((change, level), surrounding) in changes.iter_mut().zip(levels).zip(surrounding_levels) {
        *change += (level - surrounding) * strength(*level);
    }
}

/// 1 in the middle tones, fading to 0 at black and white.
fn midtone_weight(level: f32) -> f32 {
    1.0 - (2.0 * level.clamp(0.0, 1.0) - 1.0).powi(2)
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::effect::AppliesToLevels;
    use crate::protocol::Region;

    /// A render at full size of a 400 pixel square from a ten times larger
    /// image, so that texture's fine blur is still more than a pixel wide.
    fn placement_in_large_image() -> Placement {
        Placement {
            region: Region {
                x_pixels: 0,
                y_pixels: 0,
                width_pixels: 400,
                height_pixels: 400,
            },
            image_size_pixels: (4000, 4000),
            output_size_pixels: (400, 400),
        }
    }

    /// A grey picture with a square of another grey in the middle.
    fn square_on_grey(square_level: u8) -> RgbaImage {
        RgbaImage::from_fn(400, 400, |column, row| {
            let inside = (180..220).contains(&column) && (180..220).contains(&row);
            let level = [110, square_level][usize::from(inside)];
            Rgba([level, level, level, 255])
        })
    }

    fn after(square_level: u8, adjustments: Adjustments) -> RgbaImage {
        let mut pixels = square_on_grey(square_level);
        LocalContrast::new(&adjustments)
            .unwrap()
            .apply_to_levels(&mut pixels, &placement_in_large_image());
        pixels
    }

    fn clarity(amount: f32) -> Adjustments {
        Adjustments {
            clarity: amount,
            ..Adjustments::default()
        }
    }

    #[test]
    fn neutral_sliders_change_nothing() {
        assert!(LocalContrast::new(&Adjustments::default()).is_none());
    }

    #[test]
    fn clarity_strengthens_a_gentle_shape() {
        let clearer = after(118, clarity(100.0));
        assert!(
            clearer.get_pixel(200, 200).0[0] > 118,
            "inside: {:?}",
            clearer.get_pixel(200, 200)
        );
        assert_eq!(
            clearer.get_pixel(20, 20).0,
            [110, 110, 110, 255],
            "far from the shape"
        );
    }

    #[test]
    fn clarity_leaves_no_halo_beside_a_strong_edge() {
        let clearer = after(220, clarity(100.0));
        let beside = clearer.get_pixel(170, 200).0[0];
        assert!(
            beside.abs_diff(110) <= 3,
            "ten pixels outside the edge: {beside}"
        );
    }

    #[test]
    fn negative_texture_softens_an_edge() {
        let softer = after(
            150,
            Adjustments {
                texture: -100.0,
                ..Adjustments::default()
            },
        );
        assert!(softer.get_pixel(180, 200).0[0] < 150);
        assert!(softer.get_pixel(179, 200).0[0] > 110);
    }
}
