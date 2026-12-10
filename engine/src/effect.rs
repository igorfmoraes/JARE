//! What every step of developing a render has in common.

use crate::placement::Placement;
use crate::working_image::WorkingImage;

/// One step of developing a render, such as the tone curve or the vignette.
pub trait Effect: Sync {
    /// Changes `pixels`, a render placed at `placement`, in place.
    fn apply(&self, pixels: &mut WorkingImage, placement: &Placement);

    /// How far, in pixels of the final image, the effect looks around each
    /// pixel: a part of the image must be rendered with this much around it to
    /// look the same as it does in a render of the whole image.
    fn reach_image_pixels(&self, _image_long_side_pixels: f64) -> f64 {
        0.0
    }
}

/// Applying an effect to 8-bit levels, for tests that think in levels.
#[cfg(test)]
pub trait AppliesToLevels {
    /// Applies the effect to `levels` as if they were a render, rounding the result back to levels.
    fn apply_to_levels(&self, levels: &mut image::RgbaImage, placement: &Placement);
}

#[cfg(test)]
impl<Step: Effect + ?Sized> AppliesToLevels for Step {
    fn apply_to_levels(&self, levels: &mut image::RgbaImage, placement: &Placement) {
        let mut pixels = crate::working_image::from_levels(levels);
        self.apply(&mut pixels, placement);
        *levels = crate::working_image::eight_bit_levels(&pixels);
    }
}
