//! Vibrance and saturation: how colorful the picture is.
//!
//! Both push every color away from the grey of the same brightness, or pull it
//! towards that grey. Saturation does so evenly. Vibrance does so mostly for
//! muted colors and leaves already vivid ones nearly alone, so it can liven up
//! a picture without making skin or a red jacket garish.

use crate::adjustments::{Adjustments, SLIDER_RANGE};
use crate::effect::Effect;
use crate::placement::Placement;
use crate::rows::for_each_pixel_together;
use crate::srgb;
use crate::working_image::WorkingImage;

/// The Saturation and Vibrance sliders, as fractions from −1 to +1.
pub struct Colorfulness {
    saturation: f32,
    vibrance: f32,
}

impl Colorfulness {
    /// The change the sliders ask for, or `None` when both are at zero and the
    /// pixels can be left untouched.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Option<Self> {
        let colorfulness = Self {
            saturation: adjustments.saturation / SLIDER_RANGE,
            vibrance: adjustments.vibrance / SLIDER_RANGE,
        };
        let changes_nothing = colorfulness.saturation == 0.0 && colorfulness.vibrance == 0.0;
        (!changes_nothing).then_some(colorfulness)
    }
}

impl Effect for Colorfulness {
    /// Changes how colorful every pixel is. Transparency is left alone.
    fn apply(&self, pixels: &mut WorkingImage, _placement: &Placement) {
        for_each_pixel_together(pixels, |_, _, pixel| {
            let [red, green, blue, alpha] = *pixel;
            let [red, green, blue] = self.map([red, green, blue]);
            *pixel = [red, green, blue, alpha];
        });
    }
}

impl Colorfulness {
    fn map(&self, channels: [f32; 3]) -> [f32; 3] {
        let grey = srgb::luminance(channels);
        let vibrance_amount = self.vibrance * (1.0 - current_saturation(channels));
        let amount = (1.0 + self.saturation) * (1.0 + vibrance_amount);
        channels.map(|channel| grey + (channel - grey) * amount)
    }
}

/// How far a color is from grey: 0 for a grey, 1 for a pure, fully bright hue.
fn current_saturation(channels: [f32; 3]) -> f32 {
    let brightest = channels.into_iter().fold(f32::NEG_INFINITY, f32::max);
    let darkest = channels.into_iter().fold(f32::INFINITY, f32::min);
    if brightest <= 0.0 {
        return 0.0;
    }
    (brightest - darkest) / brightest
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::effect::AppliesToLevels;

    fn after(adjustments: Adjustments, color: [u8; 4]) -> [u8; 4] {
        let mut pixels = RgbaImage::from_pixel(1, 1, Rgba(color));
        let placement = Placement::whole_image(pixels.dimensions());
        Colorfulness::new(&adjustments)
            .unwrap()
            .apply_to_levels(&mut pixels, &placement);
        pixels.get_pixel(0, 0).0
    }

    fn spread(color: [u8; 4]) -> u8 {
        let channels = &color[..3];
        channels.iter().max().unwrap() - channels.iter().min().unwrap()
    }

    #[test]
    fn neutral_sliders_change_nothing() {
        assert!(Colorfulness::new(&Adjustments::default()).is_none());
    }

    #[test]
    fn no_saturation_leaves_grey() {
        let grey = after(
            Adjustments {
                saturation: -100.0,
                ..Adjustments::default()
            },
            [200, 80, 40, 255],
        );
        assert!(spread(grey) <= 1, "got {grey:?}");
    }

    #[test]
    fn more_saturation_spreads_the_channels() {
        let muted = [150, 120, 100, 255];
        let livelier = after(
            Adjustments {
                saturation: 50.0,
                ..Adjustments::default()
            },
            muted,
        );
        assert!(spread(livelier) > spread(muted), "got {livelier:?}");
    }

    #[test]
    fn vibrance_boosts_muted_colors_more_than_vivid_ones() {
        let boosted = Adjustments {
            vibrance: 100.0,
            ..Adjustments::default()
        };
        let muted = [150, 120, 100, 255];
        let vivid = [200, 60, 30, 255];
        let muted_gain = f32::from(spread(after(boosted, muted))) / f32::from(spread(muted));
        let vivid_gain = f32::from(spread(after(boosted, vivid))) / f32::from(spread(vivid));
        assert!(
            muted_gain > vivid_gain,
            "muted ×{muted_gain}, vivid ×{vivid_gain}"
        );
    }

    #[test]
    fn greys_and_transparency_stay_as_they_are() {
        let unchanged = after(
            Adjustments {
                saturation: 80.0,
                vibrance: 80.0,
                ..Adjustments::default()
            },
            [90, 90, 90, 33],
        );
        assert_eq!(unchanged, [90, 90, 90, 33]);
    }
}
