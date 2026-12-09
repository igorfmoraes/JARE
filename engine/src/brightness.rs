//! Brightness as a plane of its own, and changes to it.
//!
//! Effects on detail, like clarity, sharpening and noise reduction, work on how
//! bright each pixel looks and leave its color alone: they compute a change of
//! brightness per pixel and add it to every channel.

use image::RgbaImage;

use crate::box_blur::Plane;
use crate::rows::{for_each_pixel_together, update_color_channels};
use crate::srgb;

/// How bright every pixel looks, from 0 to 1.
pub fn brightness_plane(pixels: &RgbaImage) -> Plane {
    Plane::from_pixels(pixels, |[red, green, blue, _]| {
        srgb::luminance([red, green, blue].map(srgb::level_to_fraction))
    })
}

/// Brightens or darkens every pixel by its change, the same on every channel.
pub fn add_to_every_channel(pixels: &mut RgbaImage, changes: &Plane) {
    let width = pixels.width() as usize;
    for_each_pixel_together(pixels, |column, row, pixel| {
        let change = changes.values[row as usize * width + column as usize];
        update_color_channels(pixel, |level| srgb::shift_level(level, change));
    });
}
