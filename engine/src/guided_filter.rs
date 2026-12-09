//! Smoothing that keeps edges: the guided filter of He, Sun and Tang, guided by
//! the plane itself.
//!
//! Around every pixel, the filter fits the values to a flat average plus a share
//! of their variation. Where the values vary much more than `edge_level`, as
//! across an edge, the variation is kept; where they vary less, as on a smooth
//! sky or in noise, they are flattened to the average. It is built from four
//! blurs, so like them it costs the same whatever its radius.

use crate::box_blur::Plane;

/// How many blur radii away a pixel still affects another: two blurs in a row,
/// each reaching three radii.
pub const REACH_IN_RADII: f64 = 6.0;
/// The filter is fitted on a copy reduced until its radius is about this many
/// pixels: how much of the plane is kept, and the average around it, change
/// smoothly, so they lose nothing when worked out on fewer pixels and grown
/// back. This is the fast guided filter of He and Sun.
const REDUCED_RADIUS_PIXELS: f64 = 2.0;

/// `plane`, smoothed over `radius_pixels` everywhere it varies less than
/// `edge_level`, and kept as it is where it varies more.
#[must_use]
pub fn smoothed_keeping_edges(plane: &Plane, radius_pixels: f64, edge_level: f32) -> Plane {
    let step = reduction_step(radius_pixels);
    let reduced_radius = radius_pixels / f64::from(u32::try_from(step).unwrap_or(u32::MAX));
    let (kept_shares, offsets) = fit(&plane.reduced(step), reduced_radius, edge_level);
    let size = (plane.width, plane.height);
    let kept = kept_shares
        .enlarged(step, size)
        .combined(plane, |kept_share, value| kept_share * value);
    kept.combined(&offsets.enlarged(step, size), |kept, offset| kept + offset)
}

/// Around every value, the share of its variation kept and the average added,
/// each averaged over the neighborhood.
fn fit(plane: &Plane, radius_pixels: f64, edge_level: f32) -> (Plane, Plane) {
    let smallest_variance = edge_level * edge_level;
    let mean = plane.blurred(radius_pixels);
    let mean_of_squares = plane.mapped(|value| value * value).blurred(radius_pixels);
    let kept_shares = mean_of_squares.combined(&mean, |mean_of_square, mean| {
        let variance = (mean_of_square - mean * mean).max(0.0);
        variance / (variance + smallest_variance)
    });
    let offsets = kept_shares.combined(&mean, |kept_share, mean| mean * (1.0 - kept_share));
    (
        kept_shares.blurred(radius_pixels),
        offsets.blurred(radius_pixels),
    )
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the step is a small positive whole number"
)]
fn reduction_step(radius_pixels: f64) -> usize {
    (radius_pixels / REDUCED_RADIUS_PIXELS).floor().max(1.0) as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plane(width: usize, value: impl Fn(usize) -> f32) -> Plane {
        Plane {
            width,
            height: 8,
            values: (0..width * 8).map(|index| value(index % width)).collect(),
        }
    }

    #[test]
    fn a_strong_edge_stays_sharp() {
        let step = plane(40, |column| if column < 20 { 0.2 } else { 0.8 });
        let smoothed = smoothed_keeping_edges(&step, 4.0, 0.05);
        let at = |column: usize| smoothed.values[3 * 40 + column];
        assert!(
            (at(18) - 0.2).abs() < 0.02 && (at(21) - 0.8).abs() < 0.02,
            "{} {}",
            at(18),
            at(21)
        );
    }

    /// Mid grey, a hundredth lighter and darker on alternate columns.
    fn ripple(column: usize) -> f32 {
        [0.51, 0.49][column % 2]
    }

    #[test]
    fn faint_ripples_are_flattened() {
        let smoothed = smoothed_keeping_edges(&plane(40, ripple), 4.0, 0.05);
        let interior = smoothed
            .values
            .as_chunks::<40>()
            .0
            .iter()
            .flat_map(|row| &row[10..30]);
        for value in interior {
            assert!((value - 0.5).abs() < 0.002, "{value}");
        }
    }
}
