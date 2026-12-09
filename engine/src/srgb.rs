//! The sRGB color space that previews are made in: how its 8-bit levels encode
//! light, and how much each of its primaries contributes to brightness.

const MAXIMUM_LEVEL: f32 = 255.0;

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
