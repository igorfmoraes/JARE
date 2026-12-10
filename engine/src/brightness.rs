//! Brightness as a plane of its own, and changes to it.
//!
//! Effects on detail, like clarity, sharpening and noise reduction, work on how
//! bright each pixel looks and leave its color alone: they compute a change of
//! brightness per pixel and add it to every channel.

use crate::box_blur::Plane;
use crate::rows::{for_each_pixel_together, update_color_channels};
use crate::srgb;
use crate::working_image::WorkingImage;

/// How bright every pixel looks: 0 for black and 1 for white.
pub fn brightness_plane(pixels: &WorkingImage) -> Plane {
    Plane::from_pixels(pixels, |[red, green, blue, _]| {
        srgb::luminance([red, green, blue])
    })
}

/// Brightens or darkens every pixel by its change, the same on every channel.
pub fn add_to_every_channel(pixels: &mut WorkingImage, changes: &Plane) {
    let width = pixels.width() as usize;
    for_each_pixel_together(pixels, |column, row, pixel| {
        let change = changes.values[row as usize * width + column as usize];
        update_color_channels(pixel, |level| level + change);
    });
}
