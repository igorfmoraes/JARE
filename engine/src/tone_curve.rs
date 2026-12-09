//! The Light panel and white balance: exposure, contrast, highlights, shadows,
//! whites, blacks, temperature and tint.
//!
//! All of them change each channel value on its own, whatever the pixel around
//! it, so together they make one curve per channel from input level to output
//! level. White balance is why the three curves differ. Each curve is worked out
//! once for the 256 possible levels, and applying it is a table lookup.

use image::{Rgba, RgbaImage};

use crate::adjustments::{Adjustments, SLIDER_RANGE};
use crate::effect::Effect;
use crate::placement::Placement;
use crate::srgb;
use crate::white_balance;

/// How far the black point moves, as a share of the whole range, at ±100 blacks.
const BLACK_POINT_RANGE: f32 = 0.1;
/// How far the white point moves, as a share of the whole range, at ±100 whites.
const WHITE_POINT_RANGE: f32 = 0.2;

type LevelTable = [u8; 256];

/// The output level for every input level, for red, green and blue.
pub struct ToneCurve {
    tables: [LevelTable; 3],
}

impl ToneCurve {
    /// Works out the curves that apply the Light panel's sliders and the white balance.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Self {
        let shape = CurveShape::from(adjustments);
        let tables =
            white_balance::channel_gains(adjustments).map(|channel_gain| shape.table(channel_gain));
        Self { tables }
    }
}

impl Effect for ToneCurve {
    /// Replaces each red, green and blue value by its level on that channel's
    /// curve. Transparency is left alone.
    fn apply(&self, pixels: &mut RgbaImage, _placement: &Placement) {
        for pixel in pixels.pixels_mut() {
            self.map_pixel(pixel);
        }
    }
}

impl ToneCurve {
    fn map_pixel(&self, pixel: &mut Rgba<u8>) {
        for (channel, table) in pixel.0.iter_mut().zip(&self.tables) {
            *channel = table[usize::from(*channel)];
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
    fn table(&self, channel_gain: f32) -> LevelTable {
        std::array::from_fn(|index| {
            let level = srgb::level_to_fraction(u8::try_from(index).unwrap_or(u8::MAX));
            srgb::fraction_to_level(self.map(level, channel_gain))
        })
    }

    /// Exposure and white balance work on light, so they are applied after
    /// undoing the sRGB encoding. The other sliders work on how bright things
    /// look, so they are applied to the encoded level, as photographers' tone
    /// curves are.
    fn map(&self, level: f32, channel_gain: f32) -> f32 {
        let light = srgb::decode(level) * self.exposure_gain * channel_gain;
        let exposed = srgb::encode(light.min(1.0));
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

#[cfg(test)]
mod tests {
    use super::*;

    fn level_after(adjustments: Adjustments, level: u8) -> u8 {
        ToneCurve::new(&adjustments).tables[1][usize::from(level)]
    }

    #[test]
    fn default_sliders_change_nothing() {
        let curve = ToneCurve::new(&Adjustments::default());
        let unchanged = curve
            .tables
            .iter()
            .all(|table| (0..=u8::MAX).all(|level| table[usize::from(level)] == level));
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
        let light_ratio = srgb::decode(srgb::level_to_fraction(brighter))
            / srgb::decode(srgb::level_to_fraction(100));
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
                curve.tables.iter().all(|table| table.is_sorted()),
                "contrast {contrast}, shadows {shadows}"
            );
        }
    }

    #[test]
    fn warmer_light_makes_a_grey_warm() {
        let curve = ToneCurve::new(&Adjustments {
            temperature: 70.0,
            ..Adjustments::default()
        });
        let [red, _, blue] = curve.tables.map(|table| table[128]);
        assert!(red > 128 && blue < 128, "red {red}, blue {blue}");
    }

    #[test]
    fn transparency_is_left_alone() {
        let mut pixels = RgbaImage::from_pixel(1, 1, Rgba([100, 100, 100, 77]));
        let placement = Placement::whole_image((1, 1));
        ToneCurve::new(&Adjustments {
            exposure: 2.0,
            ..Adjustments::default()
        })
        .apply(&mut pixels, &placement);
        assert_eq!(pixels.get_pixel(0, 0).0[3], 77);
        assert!(pixels.get_pixel(0, 0).0[0] > 100);
    }
}
