//! What every step of developing a render has in common.

use image::RgbaImage;

use crate::placement::Placement;

/// One step of developing a render, such as the tone curve or the vignette.
pub trait Effect: Sync {
    /// Changes `pixels`, a render placed at `placement`, in place.
    fn apply(&self, pixels: &mut RgbaImage, placement: &Placement);

    /// How far, in pixels of the final image, the effect looks around each
    /// pixel: a part of the image must be rendered with this much around it to
    /// look the same as it does in a render of the whole image.
    fn reach_image_pixels(&self, _image_long_side_pixels: f64) -> f64 {
        0.0
    }
}
