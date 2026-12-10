//! Applies every adjustment to a render, in the order a photographer expects:
//! noise first, while it is still faint, then haze, as it lies over the scene,
//! then white balance and the Light panel, how colorful the result is, the
//! contrast of detail and its sharpness, and finally the vignette and grain,
//! which belong to the lens and the film.

use crate::adjustments::Adjustments;
use crate::color_noise_reduction::ColorNoiseReduction;
use crate::colorfulness::Colorfulness;
use crate::dehaze::Dehaze;
use crate::effect::Effect;
use crate::grain::Grain;
use crate::local_contrast::LocalContrast;
use crate::noise_reduction::NoiseReduction;
use crate::placement::Placement;
use crate::sharpening::Sharpening;
use crate::tone_curve::ToneCurve;
use crate::vignette::Vignette;
use crate::working_image::WorkingImage;

/// The effects a set of adjustments asks for, in the order they apply.
pub struct Development {
    effects: Vec<Box<dyn Effect>>,
}

impl Development {
    /// The effects `adjustments` asks for; sliders at their neutral value add none.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Self {
        let effects = [
            ColorNoiseReduction::new(adjustments).map(boxed),
            NoiseReduction::new(adjustments).map(boxed),
            Dehaze::new(adjustments).map(boxed),
            Some(boxed(ToneCurve::new(adjustments))),
            Colorfulness::new(adjustments).map(boxed),
            LocalContrast::new(adjustments).map(boxed),
            Sharpening::new(adjustments).map(boxed),
            Vignette::new(adjustments).map(boxed),
            Grain::new(adjustments).map(boxed),
        ];
        Self {
            effects: effects.into_iter().flatten().collect(),
        }
    }

    /// Applies every effect to `pixels`, a render placed at `placement`.
    pub fn apply(&self, pixels: &mut WorkingImage, placement: &Placement) {
        for effect in &self.effects {
            effect.apply(pixels, placement);
        }
    }

    /// How far, in whole pixels of the final image, the effects look around
    /// each pixel.
    #[must_use]
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "the reach is a small positive share of the image size"
    )]
    pub fn reach_image_pixels(&self, image_long_side_pixels: f64) -> u32 {
        let reaches = self
            .effects
            .iter()
            .map(|effect| effect.reach_image_pixels(image_long_side_pixels));
        reaches.fold(0.0, f64::max).ceil() as u32
    }
}

fn boxed(effect: impl Effect + 'static) -> Box<dyn Effect> {
    Box::new(effect)
}
