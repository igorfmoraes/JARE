//! A curve from one value to another, worked out at many points between black
//! and white and blended between them: far quicker than working it out for
//! every pixel. Values past black or white are rare, and are worked out exactly.

/// Intervals between the points worked out: fine enough that blending between
/// them is off by about one 16-bit level at most, where sRGB bends the most.
const SAMPLE_INTERVALS: usize = 4096;

/// A curve, sampled from 0 to 1.
pub struct SampledCurve<Curve> {
    samples: Vec<f32>,
    curve: Curve,
}

impl<Curve: Fn(f32) -> f32> SampledCurve<Curve> {
    /// Works `curve` out at every sample point.
    #[allow(
        clippy::cast_precision_loss,
        reason = "sample indices are far below 2^24"
    )]
    pub fn new(curve: Curve) -> Self {
        let samples = (0..=SAMPLE_INTERVALS)
            .map(|step| curve(step as f32 / SAMPLE_INTERVALS as f32))
            .collect();
        Self { samples, curve }
    }

    /// The curve at `value`.
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        clippy::cast_precision_loss,
        reason = "the value is inside 0..=1 before it becomes a sample index"
    )]
    pub fn at(&self, value: f32) -> f32 {
        if !(0.0..=1.0).contains(&value) {
            return (self.curve)(value);
        }
        let position = value * SAMPLE_INTERVALS as f32;
        let before = (position as usize).min(SAMPLE_INTERVALS - 1);
        let progress = position - before as f32;
        let (first, second) = (self.samples[before], self.samples[before + 1]);
        first + (second - first) * progress
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_curve_inside_and_outside_its_samples() {
        let square = SampledCurve::new(|value: f32| value * value);
        for value in [0.0, 0.123, 0.5, 0.999, 1.0] {
            assert!((square.at(value) - value * value).abs() < 1e-6, "{value}");
        }
        assert!((square.at(1.5) - 2.25).abs() < 1e-6);
        assert!((square.at(-0.5) - 0.25).abs() < 1e-6);
    }
}
