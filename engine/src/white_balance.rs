//! Temperature and tint: shifting the colors towards warm or cool light, and
//! towards magenta or green.

use crate::adjustments::{Adjustments, SLIDER_RANGE};
use crate::srgb;

/// How far, in stops, red and blue light move in opposite directions at ±100
/// temperature.
const TEMPERATURE_RANGE_STOPS: f32 = 0.5;
/// How far, in stops, green light moves at ±100 tint.
const TINT_RANGE_STOPS: f32 = 0.35;

/// What to multiply the red, green and blue light by.
///
/// The multipliers are scaled together so that a grey keeps its brightness:
/// white balance changes the color of the light, not how much of it there is.
#[must_use]
pub fn channel_gains(adjustments: &Adjustments) -> [f32; 3] {
    let temperature_stops = adjustments.temperature / SLIDER_RANGE * TEMPERATURE_RANGE_STOPS;
    let tint_stops = adjustments.tint / SLIDER_RANGE * TINT_RANGE_STOPS;
    let gains = [
        temperature_stops.exp2(),
        (-tint_stops).exp2(),
        (-temperature_stops).exp2(),
    ];
    let brightness = srgb::luminance(gains);
    gains.map(|gain| gain / brightness)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neutral_sliders_leave_the_light_alone() {
        let gains = channel_gains(&Adjustments::default());
        assert!(
            gains.iter().all(|gain| (gain - 1.0).abs() < 1e-6),
            "{gains:?}"
        );
    }

    #[test]
    fn warmer_adds_red_and_removes_blue() {
        let [red, _, blue] = channel_gains(&Adjustments {
            temperature: 60.0,
            ..Adjustments::default()
        });
        assert!(red > 1.0 && blue < 1.0, "red ×{red}, blue ×{blue}");
    }

    #[test]
    fn positive_tint_removes_green() {
        let [red, green, _] = channel_gains(&Adjustments {
            tint: 60.0,
            ..Adjustments::default()
        });
        assert!(green < red, "green ×{green}, red ×{red}");
    }

    #[test]
    fn a_grey_keeps_its_brightness() {
        let gains = channel_gains(&Adjustments {
            temperature: -80.0,
            tint: 45.0,
            ..Adjustments::default()
        });
        assert!((srgb::luminance(gains) - 1.0).abs() < 1e-6);
    }
}
