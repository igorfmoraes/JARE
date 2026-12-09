//! The edits applied to a render, as the interface's sliders show them.

use serde::Deserialize;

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
}
