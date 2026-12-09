//! The Light panel: exposure, contrast, highlights, shadows, whites and blacks.
//!
//! All of them change each channel value on its own, whatever the pixel around
//! it, so together they make one curve from input level to output level. The
//! curve is worked out once for the 256 possible levels, and applying it is a
//! table lookup per channel.

use image::RgbaImage;

use crate::adjustments::Adjustments;

/// How far the black point moves, as a share of the whole range, at ±100 blacks.
const BLACK_POINT_RANGE: f32 = 0.1;
/// How far the white point moves, as a share of the whole range, at ±100 whites.
const WHITE_POINT_RANGE: f32 = 0.2;
const SLIDER_RANGE: f32 = 100.0;
const LEVEL_COUNT: usize = 256;
const MAXIMUM_LEVEL: f32 = 255.0;

/// The output level for every input level.
pub struct ToneCurve {
    table: [u8; LEVEL_COUNT],
}

impl ToneCurve {
    /// Works out the curve that applies the Light panel's sliders.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Self {
        let shape = CurveShape::from(adjustments);
        let table = std::array::from_fn(|index| encode_level(shape.map(decode_level(index))));
        Self { table }
    }

    /// Replaces each red, green and blue value by its level on the curve.
    /// Transparency is left alone.
    pub fn apply(&self, pixels: &mut RgbaImage) {
        let color_channels = pixels
            .pixels_mut()
            .flat_map(|pixel| pixel.0.iter_mut().take(3));
        for channel in color_channels {
            *channel = self.table[usize::from(*channel)];
        }
    }
}

/// The sliders converted to the numbers the curve is computed from.
/// Levels are fractions: 0 is black and 1 is white.
struct CurveShape {
    exposure_gain: f32,
    black_point: f32,
    white_point: f32,
    shadows: f32,
    highlights: f32,
    contrast: f32,
}

impl From<&Adjustments> for CurveShape {
    fn from(adjustments: &Adjustments) -> Self {
        Self {
            exposure_gain: adjustments.exposure.exp2(),
            black_point: -adjustments.blacks / SLIDER_RANGE * BLACK_POINT_RANGE,
            white_point: 1.0 - adjustments.whites / SLIDER_RANGE * WHITE_POINT_RANGE,
            shadows: adjustments.shadows / SLIDER_RANGE,
            highlights: adjustments.highlights / SLIDER_RANGE,
            contrast: adjustments.contrast / SLIDER_RANGE,
        }
    }
}

impl CurveShape {
    /// Exposure works on light, so it is applied after undoing the sRGB encoding.
    /// The other sliders work on how bright things look, so they are applied to
    /// the encoded level, as photographers' tone curves are.
    fn map(&self, level: f32) -> f32 {
        let exposed = linear_to_srgb((srgb_to_linear(level) * self.exposure_gain).min(1.0));
        let levelled =
            ((exposed - self.black_point) / (self.white_point - self.black_point)).clamp(0.0, 1.0);
        let toned = levelled
            + self.shadows * shadow_weight(levelled)
            + self.highlights * highlight_weight(levelled);
        with_contrast(toned, self.contrast)
    }
}

/// Peaks at a third of the range and fades to nothing at black and white, so
/// moving shadows never clips. Small enough that the curve never turns back.
fn shadow_weight(level: f32) -> f32 {
    level * (1.0 - level).powi(2)
}

/// The mirror image of [`shadow_weight`], peaking at two thirds of the range.
fn highlight_weight(level: f32) -> f32 {
    level.powi(2) * (1.0 - level)
}

/// Blends towards an S-curve through middle grey for positive contrast, and
/// away from it for negative contrast. Black and white stay where they are.
fn with_contrast(level: f32, contrast: f32) -> f32 {
    let s_curve = level * level * (3.0 - 2.0 * level);
    level + contrast * (s_curve - level)
}

fn srgb_to_linear(level: f32) -> f32 {
    if level <= 0.040_45 {
        level / 12.92
    } else {
        ((level + 0.055) / 1.055).powf(2.4)
    }
}

fn linear_to_srgb(light: f32) -> f32 {
    if light <= 0.003_130_8 {
        light * 12.92
    } else {
        1.055 * light.powf(1.0 / 2.4) - 0.055
    }
}

fn decode_level(index: usize) -> f32 {
    f32::from(u8::try_from(index).unwrap_or(u8::MAX)) / MAXIMUM_LEVEL
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the value is clamped to 0..=255 before the conversion"
)]
fn encode_level(level: f32) -> u8 {
    (level.clamp(0.0, 1.0) * MAXIMUM_LEVEL).round() as u8
}

#[cfg(test)]
mod tests {
    use image::Rgba;

    use super::*;

    fn level_after(adjustments: Adjustments, level: u8) -> u8 {
        ToneCurve::new(&adjustments).table[usize::from(level)]
    }

    #[test]
    fn default_sliders_change_nothing() {
        let curve = ToneCurve::new(&Adjustments::default());
        let unchanged = (0..=u8::MAX).all(|level| curve.table[usize::from(level)] == level);
        assert!(unchanged);
    }

    #[test]
    fn one_stop_of_exposure_doubles_the_light() {
        let brighter = level_after(
            Adjustments {
                exposure: 1.0,
                ..Adjustments::default()
            },
            100,
        );
        let light_ratio =
            srgb_to_linear(decode_level(usize::from(brighter))) / srgb_to_linear(decode_level(100));
        assert!(
            (light_ratio - 2.0).abs() < 0.05,
            "the light was multiplied by {light_ratio}"
        );
    }

    #[test]
    fn contrast_spreads_levels_away_from_middle_grey() {
        let punchy = Adjustments {
            contrast: 100.0,
            ..Adjustments::default()
        };
        assert!(level_after(punchy, 60) < 60);
        assert!(level_after(punchy, 200) > 200);
        assert_eq!(level_after(punchy, 0), 0);
        assert_eq!(level_after(punchy, 255), 255);
    }

    #[test]
    fn shadows_lift_dark_levels_more_than_bright_ones() {
        let lifted = Adjustments {
            shadows: 100.0,
            ..Adjustments::default()
        };
        assert!(level_after(lifted, 60) - 60 > level_after(lifted, 220) - 220);
    }

    #[test]
    fn negative_highlights_recover_bright_levels_more_than_dark_ones() {
        let recovered = Adjustments {
            highlights: -100.0,
            ..Adjustments::default()
        };
        assert!(220 - level_after(recovered, 220) > 60 - level_after(recovered, 60));
    }

    #[test]
    fn whites_and_blacks_move_the_ends() {
        assert!(
            level_after(
                Adjustments {
                    whites: 100.0,
                    ..Adjustments::default()
                },
                220
            ) > 240
        );
        assert!(
            level_after(
                Adjustments {
                    blacks: -100.0,
                    ..Adjustments::default()
                },
                20
            ) < 5
        );
        assert!(
            level_after(
                Adjustments {
                    blacks: 100.0,
                    ..Adjustments::default()
                },
                0
            ) > 15
        );
    }

    #[test]
    fn extreme_sliders_never_turn_the_curve_back() {
        let extremes = [
            (-100.0, -100.0),
            (-100.0, 100.0),
            (100.0, -100.0),
            (100.0, 100.0),
        ];
        for (contrast, shadows) in extremes {
            let curve = ToneCurve::new(&Adjustments {
                contrast,
                shadows,
                highlights: -shadows,
                ..Adjustments::default()
            });
            assert!(
                curve.table.is_sorted(),
                "contrast {contrast}, shadows {shadows}"
            );
        }
    }

    #[test]
    fn transparency_is_left_alone() {
        let mut pixels = RgbaImage::from_pixel(1, 1, Rgba([100, 100, 100, 77]));
        ToneCurve::new(&Adjustments {
            exposure: 2.0,
            ..Adjustments::default()
        })
        .apply(&mut pixels);
        assert_eq!(pixels.get_pixel(0, 0).0[3], 77);
        assert!(pixels.get_pixel(0, 0).0[0] > 100);
    }
}
