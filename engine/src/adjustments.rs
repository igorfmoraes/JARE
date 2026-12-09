//! The edits applied to a render, as the interface's sliders show them.

use serde::Deserialize;

/// How far most sliders go each way from zero.
pub const SLIDER_RANGE: f32 = 100.0;

/// Every slider value the engine knows how to apply. A slider left out of a
/// request is at its default, which changes nothing; sliders the engine does not
/// apply yet are ignored.
#[derive(Debug, Deserialize, PartialEq, Clone, Copy, Default)]
#[serde(default)]
pub struct Adjustments {
    /// Brightness change in stops, from −5 to +5: +1 doubles the light.
    pub exposure: f32,
    /// From −100, flatter, to +100, punchier.
    pub contrast: f32,
    /// From −100, recovering bright areas, to +100, brightening them.
    pub highlights: f32,
    /// From −100, deepening dark areas, to +100, opening them up.
    pub shadows: f32,
    /// From −100 to +100: moves the point that becomes pure white.
    pub whites: f32,
    /// From −100 to +100: moves the point that becomes pure black.
    pub blacks: f32,
    /// From −100, cooler and bluer, to +100, warmer and yellower.
    pub temperature: f32,
    /// From −100, greener, to +100, more magenta.
    pub tint: f32,
    /// From −100 to +100: mostly changes how colorful muted colors are.
    pub vibrance: f32,
    /// From −100, black and white, to +100: changes how colorful every color is.
    pub saturation: f32,
}
