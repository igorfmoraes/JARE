//! The edits applied to a render, as the interface's sliders show them.

use serde::Deserialize;

/// How far most sliders go each way from zero.
pub const SLIDER_RANGE: f32 = 100.0;

/// Every slider value the engine knows how to apply. A slider left out of a
/// request is at its default, which changes nothing; sliders the engine does not
/// apply yet are ignored.
#[derive(Debug, Deserialize, PartialEq, Clone, Copy)]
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
    /// From −100, smoother, to +100: the contrast of fine detail, like skin or foliage.
    pub texture: f32,
    /// From −100, softer, to +100: the contrast of larger shapes in the middle tones.
    pub clarity: f32,
    /// From −100, adding haze, to +100, cutting through haze or fog.
    pub dehaze: f32,
    /// From −100, darker corners, to +100, lighter corners.
    pub vignette_amount: f32,
    /// From 0, a vignette reaching far into the picture, to 100, only the corners.
    pub vignette_midpoint: f32,
    /// From 0, a hard edge, to 100, a gradual fade.
    pub vignette_feather: f32,
    /// From −100, following the frame's corners, to +100, a circle.
    pub vignette_roundness: f32,
    /// From 0, none, to 100: how strong the film grain is.
    pub grain_amount: f32,
    /// From 0, fine, to 100, coarse.
    pub grain_size: f32,
    /// From 0, even, to 100, uneven grain.
    pub grain_roughness: f32,
    /// From 0, none, to 150: how much edges are sharpened.
    pub sharpening_amount: f32,
    /// From 0.5 to 3 pixels of the final image: how wide sharpened edges are.
    pub sharpening_radius: f32,
    /// From 0, holding back halos, to 100, sharpening every detail fully.
    pub sharpening_detail: f32,
    /// From 0 to 100: how faint a detail may be and still be left unsharpened,
    /// so noise is not sharpened.
    pub sharpening_threshold: f32,
    /// From 0, none, to 100: how strongly brightness noise is smoothed.
    pub noise_reduction_amount: f32,
    /// From 0, smoothing fine detail too, to 100, keeping it.
    pub noise_reduction_detail: f32,
    /// From 0, flat, to 100: how much of the smoothed texture is given back.
    pub noise_reduction_contrast: f32,
    /// From 0, none, to 100: how strongly color speckles are smoothed.
    pub color_noise_reduction_amount: f32,
    /// From 0, blending small colored details away, to 100, keeping them.
    pub color_noise_reduction_detail: f32,
    /// From 0 to 100: how large the color blotches smoothed away may be.
    pub color_noise_reduction_smoothness: f32,
}

impl Default for Adjustments {
    /// Every slider at the value that changes nothing, as the interface defines them.
    fn default() -> Self {
        Self {
            exposure: 0.0,
            contrast: 0.0,
            highlights: 0.0,
            shadows: 0.0,
            whites: 0.0,
            blacks: 0.0,
            temperature: 0.0,
            tint: 0.0,
            vibrance: 0.0,
            saturation: 0.0,
            texture: 0.0,
            clarity: 0.0,
            dehaze: 0.0,
            vignette_amount: 0.0,
            vignette_midpoint: 50.0,
            vignette_feather: 50.0,
            vignette_roundness: 0.0,
            grain_amount: 0.0,
            grain_size: 25.0,
            grain_roughness: 50.0,
            sharpening_amount: 0.0,
            sharpening_radius: 1.0,
            sharpening_detail: 25.0,
            sharpening_threshold: 0.0,
            noise_reduction_amount: 0.0,
            noise_reduction_detail: 50.0,
            noise_reduction_contrast: 0.0,
            color_noise_reduction_amount: 0.0,
            color_noise_reduction_detail: 50.0,
            color_noise_reduction_smoothness: 50.0,
        }
    }
}

/// A slider value as a fraction: from −1 to +1, or from 0 to 1.
#[must_use]
pub fn fraction(slider_value: f32) -> f32 {
    slider_value / SLIDER_RANGE
}
