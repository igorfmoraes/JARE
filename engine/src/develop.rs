//! Applies every adjustment to a render, in the order a photographer expects:
//! haze first, as it lies over the scene, then white balance and the Light
//! panel, how colorful the result is, the contrast of detail, and finally the
//! vignette and grain, which belong to the lens and the film.

use image::RgbaImage;

use crate::adjustments::Adjustments;
use crate::colorfulness::Colorfulness;
use crate::dehaze::{Dehaze, HAZE_RADIUS_SHARE};
use crate::grain::Grain;
use crate::local_contrast::{CLARITY_RADIUS_SHARE, LocalContrast, TEXTURE_RADIUS_SHARE};
use crate::placement::Placement;
use crate::tone_curve::ToneCurve;
use crate::vignette::Vignette;

/// How many blur radii away a pixel still noticeably affects another.
const BLUR_REACH_IN_RADII: f64 = 3.0;

/// Applies `adjustments` to `pixels`, a render placed at `placement`.
pub fn develop(adjustments: &Adjustments, pixels: &mut RgbaImage, placement: &Placement) {
    if let Some(dehaze) = Dehaze::new(adjustments) {
        dehaze.apply(pixels, placement);
    }
    ToneCurve::new(adjustments).apply(pixels);
    if let Some(colorfulness) = Colorfulness::new(adjustments) {
        colorfulness.apply(pixels);
    }
    if let Some(local_contrast) = LocalContrast::new(adjustments) {
        local_contrast.apply(pixels, placement);
    }
    if let Some(vignette) = Vignette::new(adjustments) {
        vignette.apply(pixels, placement);
    }
    if let Some(grain) = Grain::new(adjustments) {
        grain.apply(pixels, placement);
    }
}

/// How far, in pixels of the final image, the adjustments look around each
/// pixel: a part of the image must be rendered with this much around it to
/// look the same as it does in a render of the whole image.
#[must_use]
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the reach is a small positive share of the image size"
)]
pub fn reach_image_pixels(adjustments: &Adjustments, image_long_side_pixels: f64) -> u32 {
    let radius_shares = [
        (adjustments.texture != 0.0, TEXTURE_RADIUS_SHARE),
        (adjustments.clarity != 0.0, CLARITY_RADIUS_SHARE),
        (adjustments.dehaze > 0.0, HAZE_RADIUS_SHARE),
    ];
    let largest_share = radius_shares
        .iter()
        .filter(|(active, _)| *active)
        .map(|(_, share)| *share)
        .fold(0.0, f64::max);
    (largest_share * image_long_side_pixels * BLUR_REACH_IN_RADII).ceil() as u32
}
