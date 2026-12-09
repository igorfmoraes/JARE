//! Texture and clarity: contrast between a pixel and its surroundings.
//!
//! Both compare each pixel's brightness with a blurred copy and strengthen, or
//! soften, the difference. Texture uses a small blur, so it acts on fine detail
//! such as skin, bark or fabric. Clarity uses a large one, so it acts on larger
//! shapes, and only in the middle tones, so shadows and highlights do not clip.

use image::RgbaImage;

use crate::adjustments::{Adjustments, fraction};
use crate::box_blur::Plane;
use crate::placement::Placement;
use crate::rows::{for_each_pixel_together, for_each_row_together, update_color_channels};
use crate::srgb;

/// Clarity's blur, as a share of the final image's longer side.
pub const CLARITY_RADIUS_SHARE: f64 = 0.01;
/// Texture's blur, as a share of the final image's longer side.
pub const TEXTURE_RADIUS_SHARE: f64 = 0.0008;
const CLARITY_STRENGTH: f32 = 1.2;
const TEXTURE_STRENGTH: f32 = 1.5;
/// Blurs smaller than this, in output pixels, have no visible effect.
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

    /// Changes the contrast of detail in a render placed at `placement`.
    pub fn apply(&self, pixels: &mut RgbaImage, placement: &Placement) {
        let brightness = brightness_plane(pixels);
        let mut changes = vec![0.0; brightness.values.len()];
        let long_side = placement.image_long_side_pixels();
        let texture_radius = placement.in_output_pixels(long_side * TEXTURE_RADIUS_SHARE);
        let clarity_radius = placement.in_output_pixels(long_side * CLARITY_RADIUS_SHARE);
        let texture_strength = |_| self.texture_strength();
        let clarity_strength = |level| self.clarity_strength(level);
        let layers: [(f32, f64, &Strength<'_>); 2] = [
            (self.texture, texture_radius, &texture_strength),
            (self.clarity, clarity_radius, &clarity_strength),
        ];
        let visible_layers = layers.into_iter().filter(|(amount, radius, _)| {
            *amount != 0.0 && *radius >= SMALLEST_VISIBLE_RADIUS_PIXELS
        });
        for (_, radius, strength) in visible_layers {
            add_detail(&mut changes, &brightness, radius, strength);
        }
        add_to_every_channel(pixels, &changes);
    }

    fn texture_strength(&self) -> f32 {
        self.texture * TEXTURE_STRENGTH
    }

    fn clarity_strength(&self, level: f32) -> f32 {
        self.clarity * CLARITY_STRENGTH * midtone_weight(level)
    }
}

/// How bright every pixel looks, from 0 to 1.
pub fn brightness_plane(pixels: &RgbaImage) -> Plane {
    Plane::from_pixels(pixels, |[red, green, blue, _]| {
        srgb::luminance([red, green, blue].map(srgb::level_to_fraction))
    })
}

/// Adds to `changes` the difference between each pixel and its blurred
/// surroundings, weighted by `strength` of the pixel's brightness.
fn add_detail(
    changes: &mut [f32],
    brightness: &Plane,
    radius_pixels: f64,
    strength: &Strength<'_>,
) {
    let surroundings = brightness.blurred(radius_pixels);
    let width = brightness.width;
    for_each_row_together(changes, width, |row, row_changes| {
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
    1.0 - (2.0 * level - 1.0).powi(2)
}

/// Brightens or darkens every pixel by its change, the same on every channel.
pub fn add_to_every_channel(pixels: &mut RgbaImage, changes: &[f32]) {
    let width = pixels.width() as usize;
    for_each_pixel_together(pixels, |column, row, pixel| {
        let change = changes[row as usize * width + column as usize];
        update_color_channels(pixel, |level| srgb::shift_level(level, change));
    });
}

#[cfg(test)]
mod tests {
    use image::Rgba;

    use super::*;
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

    /// A grey picture with a lighter square in the middle.
    fn square_on_grey() -> RgbaImage {
        RgbaImage::from_fn(400, 400, |column, row| {
            let inside = (180..220).contains(&column) && (180..220).contains(&row);
            let level = 110 + 40 * u8::from(inside);
            Rgba([level, level, level, 255])
        })
    }

    fn after(adjustments: Adjustments) -> RgbaImage {
        let mut pixels = square_on_grey();
        LocalContrast::new(&adjustments)
            .unwrap()
            .apply(&mut pixels, &placement_in_large_image());
        pixels
    }

    #[test]
    fn neutral_sliders_change_nothing() {
        assert!(LocalContrast::new(&Adjustments::default()).is_none());
    }

    #[test]
    fn clarity_sets_an_edge_further_apart() {
        let clearer = after(Adjustments {
            clarity: 100.0,
            ..Adjustments::default()
        });
        assert!(
            clearer.get_pixel(181, 200).0[0] > 150,
            "inside the edge: {:?}",
            clearer.get_pixel(181, 200)
        );
        assert!(
            clearer.get_pixel(178, 200).0[0] < 110,
            "outside the edge: {:?}",
            clearer.get_pixel(178, 200)
        );
        assert_eq!(
            clearer.get_pixel(20, 20).0,
            [110, 110, 110, 255],
            "far from the edge"
        );
    }

    #[test]
    fn negative_texture_softens_an_edge() {
        let softer = after(Adjustments {
            texture: -100.0,
            ..Adjustments::default()
        });
        assert!(softer.get_pixel(180, 200).0[0] < 150);
        assert!(softer.get_pixel(179, 200).0[0] > 110);
    }
}
