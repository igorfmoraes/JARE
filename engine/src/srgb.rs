//! The sRGB color space that renders are made in: how its levels encode light,
//! and how much each of its primaries contributes to brightness.

use std::sync::LazyLock;

use crate::sampled_curve::SampledCurve;

const MAXIMUM_LEVEL: f32 = 255.0;

type LevelCurve = SampledCurve<fn(f32) -> f32>;

static DECODING: LazyLock<LevelCurve> =
    LazyLock::new(|| SampledCurve::new(decode as fn(f32) -> f32));
static ENCODING: LazyLock<LevelCurve> =
    LazyLock::new(|| SampledCurve::new(encode as fn(f32) -> f32));

/// How much red, green and blue light each add to the brightness of a color.
pub const LUMINANCE_WEIGHTS: [f32; 3] = [0.2126, 0.7152, 0.0722];

/// The brightness of a color, from the light or the levels of its channels.
#[must_use]
pub fn luminance(channels: [f32; 3]) -> f32 {
    channels
        .iter()
        .zip(LUMINANCE_WEIGHTS)
        .map(|(channel, weight)| channel * weight)
        .sum()
}

/// Turns a fraction into the nearest 8-bit level, clipping what lies outside
/// black and white.
#[must_use]
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the value is clamped to 0..=255 before the conversion"
)]
pub fn fraction_to_level(fraction: f32) -> u8 {
    (fraction.clamp(0.0, 1.0) * MAXIMUM_LEVEL).round() as u8
}

/// How much light a level is: [`decode`], sampled for speed.
#[must_use]
pub fn light_of(level: f32) -> f32 {
    DECODING.at(level)
}

/// The level that shows an amount of light: [`encode`], sampled for speed.
#[must_use]
pub fn level_of(light: f32) -> f32 {
    ENCODING.at(light)
}

/// Undoes the sRGB encoding: from how bright a level looks to how much light it is.
#[must_use]
pub fn decode(level: f32) -> f32 {
    if level <= 0.040_45 {
        level / 12.92
    } else {
        ((level + 0.055) / 1.055).powf(2.4)
    }
}

/// Applies the sRGB encoding: from an amount of light to how bright it looks.
#[must_use]
pub fn encode(light: f32) -> f32 {
    if light <= 0.003_130_8 {
        light * 12.92
    } else {
        1.055 * light.powf(1.0 / 2.4) - 0.055
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sampled_curves_match_the_formulas() {
        for value in [0.0, 0.002, 0.04, 0.2, 0.5, 0.97, 1.0, 1.3, -0.1] {
            assert!((light_of(value) - decode(value)).abs() < 2e-5, "{value}");
            assert!((level_of(value) - encode(value)).abs() < 2e-5, "{value}");
        }
    }

    #[test]
    fn encoding_undoes_decoding() {
        for level in [0.0, 0.01, 0.3, 0.8, 1.0, 1.5] {
            assert!((encode(decode(level)) - level).abs() < 1e-5, "{level}");
        }
    }

    #[test]
    fn fractions_round_to_the_nearest_level_and_clip() {
        assert_eq!(fraction_to_level(0.5), 128);
        assert_eq!(fraction_to_level(1.7), 255);
        assert_eq!(fraction_to_level(-0.3), 0);
    }
}
