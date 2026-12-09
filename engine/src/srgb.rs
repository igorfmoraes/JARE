//! The sRGB color space that previews are made in: how its 8-bit levels encode
//! light, and how much each of its primaries contributes to brightness.

use std::sync::LazyLock;

const MAXIMUM_LEVEL: f32 = 255.0;
/// Steps in the table that encodes light back to levels: fine enough that the
/// darkest levels, where the encoding is steepest, are off by under a quarter level.
const ENCODING_STEPS: usize = 16_384;

static LIGHT_OF_LEVEL: LazyLock<[f32; 256]> = LazyLock::new(|| {
    std::array::from_fn(|level| decode(level_to_fraction(u8::try_from(level).unwrap_or(u8::MAX))))
});

#[allow(
    clippy::cast_precision_loss,
    reason = "table indices are far below 2^24"
)]
static LEVEL_OF_LIGHT: LazyLock<Vec<u8>> = LazyLock::new(|| {
    (0..=ENCODING_STEPS)
        .map(|step| fraction_to_level(encode(step as f32 / ENCODING_STEPS as f32)))
        .collect()
});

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

/// Turns an 8-bit level into a fraction: 0 is black and 1 is white.
#[must_use]
pub fn level_to_fraction(level: u8) -> f32 {
    f32::from(level) / MAXIMUM_LEVEL
}

/// Turns a fraction back into the nearest 8-bit level, clipping what lies
/// outside black and white.
#[must_use]
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the value is clamped to 0..=255 before the conversion"
)]
pub fn fraction_to_level(fraction: f32) -> u8 {
    (fraction.clamp(0.0, 1.0) * MAXIMUM_LEVEL).round() as u8
}

/// Moves a level by `change`, a fraction of the whole range, staying in range.
#[must_use]
pub fn shift_level(level: u8, change: f32) -> u8 {
    fraction_to_level(level_to_fraction(level) + change)
}

/// How much light an 8-bit level is, from 0 to 1: [`decode`] looked up in a table.
#[must_use]
pub fn light_of_level(level: u8) -> f32 {
    LIGHT_OF_LEVEL[usize::from(level)]
}

/// The 8-bit level that shows an amount of light, clipped to black and white:
/// [`encode`] looked up in a table.
#[must_use]
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    reason = "the light is clamped to 0..=1 before it becomes a table index"
)]
pub fn level_of_light(light: f32) -> u8 {
    LEVEL_OF_LIGHT[(light.clamp(0.0, 1.0) * ENCODING_STEPS as f32).round() as usize]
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
    fn every_level_comes_back_through_the_tables() {
        for level in 0..=u8::MAX {
            assert_eq!(
                level_of_light(light_of_level(level)),
                level,
                "level {level}"
            );
        }
    }

    #[test]
    fn the_tables_match_the_formulas() {
        assert!((light_of_level(128) - decode(level_to_fraction(128))).abs() < 1e-6);
        assert_eq!(level_of_light(0.2), fraction_to_level(encode(0.2)));
        assert_eq!(level_of_light(1.5), 255);
    }
}
