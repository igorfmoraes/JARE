//! Applies every adjustment to a render, in the order a photographer expects:
//! white balance and the Light panel first, then how colorful the result is.

use image::RgbaImage;

use crate::adjustments::Adjustments;
use crate::colorfulness::Colorfulness;
use crate::tone_curve::ToneCurve;

/// Applies `adjustments` to `pixels` in place.
pub fn develop(adjustments: &Adjustments, pixels: &mut RgbaImage) {
    ToneCurve::new(adjustments).apply(pixels);
    if let Some(colorfulness) = Colorfulness::new(adjustments) {
        colorfulness.apply(pixels);
    }
}
