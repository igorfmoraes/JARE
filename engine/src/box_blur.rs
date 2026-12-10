//! A fast blur close to a Gaussian one: three box blurs in a row, across and
//! then down. Each box blur keeps a running sum, so it costs the same whatever
//! its radius.

use std::thread;

use crate::rows::{Pixel, for_each_row_together};
use crate::working_image::WorkingImage;

const PASS_COUNT: usize = 3;

/// A grid of values, row after row, such as the brightness of every pixel.
#[derive(Clone, Debug, PartialEq)]
pub struct Plane {
    /// Values per row.
    pub width: usize,
    /// Number of rows.
    pub height: usize,
    /// The values, row after row.
    pub values: Vec<f32>,
}

impl Plane {
    /// The plane of `measure(pixel)` for every pixel of `pixels`.
    pub fn from_pixels(pixels: &WorkingImage, measure: impl Fn(Pixel) -> f32 + Sync) -> Self {
        let width = pixels.width() as usize;
        let (pixel_values, _) = pixels.as_raw().as_chunks::<4>();
        let mut values = vec![0.0; pixel_values.len()];
        for_each_row_together(&mut values, width, |row, row_values| {
            let row_pixels = &pixel_values[row * width..][..width];
            measure_row(row_values, row_pixels, &measure);
        });
        Self {
            width,
            height: pixels.height() as usize,
            values,
        }
    }

    /// The plane of `transform(value)` for every value.
    #[must_use]
    pub fn mapped(&self, transform: impl Fn(f32) -> f32 + Sync) -> Self {
        self.combined(self, |value, _| transform(value))
    }

    /// The plane of `combine(value, other value)` for every pair of values at
    /// the same place in this plane and `other`, which has the same size.
    #[must_use]
    pub fn combined(&self, other: &Self, combine: impl Fn(f32, f32) -> f32 + Sync) -> Self {
        let mut values = vec![0.0; self.values.len()];
        for_each_row_together(&mut values, self.width, |row, row_values| {
            let start = row * self.width;
            let rows = (
                &self.values[start..][..self.width],
                &other.values[start..][..self.width],
            );
            combine_row(row_values, rows, &combine);
        });
        Self { values, ..*self }
    }

    /// The plane shrunk `step` times in each direction, every value the
    /// average of the block of up to `step` by `step` values it covers.
    #[must_use]
    pub fn reduced(&self, step: usize) -> Self {
        if step == 1 {
            return self.clone();
        }
        let (width, height) = (self.width.div_ceil(step), self.height.div_ceil(step));
        let mut values = vec![0.0; width * height];
        for_each_row_together(&mut values, width, |row, row_values| {
            let source_rows = self
                .values
                .chunks_exact(self.width)
                .skip(row * step)
                .take(step);
            average_blocks(row_values, source_rows, step);
        });
        Self {
            width,
            height,
            values,
        }
    }

    /// The plane, reduced `step` times by [`Plane::reduced`], grown back to
    /// `size`, blending smoothly between its values.
    #[must_use]
    pub fn enlarged(&self, step: usize, (width, height): (usize, usize)) -> Self {
        if step == 1 {
            return self.clone();
        }
        let column_taps: Vec<Tap> = (0..width)
            .map(|column| Tap::new(column, step, self.width))
            .collect();
        let mut values = vec![0.0; width * height];
        for_each_row_together(&mut values, width, |row, row_values| {
            let row_tap = Tap::new(row, step, self.height);
            let upper = &self.values[row_tap.before * self.width..][..self.width];
            let lower = &self.values[row_tap.after * self.width..][..self.width];
            enlarge_row(row_values, (upper, lower, row_tap.progress), &column_taps);
        });
        Self {
            width,
            height,
            values,
        }
    }

    #[must_use]
    pub fn filled(&self, value: f32) -> Self {
        Self {
            values: vec![value; self.values.len()],
            ..*self
        }
    }

    /// Blurs the plane about as much as a Gaussian blur with a standard
    /// deviation of `radius_pixels`. Past the edges, the edge values repeat.
    #[must_use]
    pub fn blurred(&self, radius_pixels: f64) -> Self {
        let half_width = box_half_width(radius_pixels);
        let mut values = self.values.clone();
        for_each_row_together(&mut values, self.width, |_, row_values| {
            blur_row(row_values, half_width);
        });
        let values = blur_columns(&values, self.width, half_width);
        Self { values, ..*self }
    }
}

fn measure_row(row_values: &mut [f32], row_pixels: &[Pixel], measure: &impl Fn(Pixel) -> f32) {
    for (value, pixel) in row_values.iter_mut().zip(row_pixels) {
        *value = measure(*pixel);
    }
}

fn combine_row(
    combined: &mut [f32],
    (values, other_values): (&[f32], &[f32]),
    combine: &impl Fn(f32, f32) -> f32,
) {
    let pairs = values.iter().zip(other_values);
    for (result, (value, other_value)) in combined.iter_mut().zip(pairs) {
        *result = combine(*value, *other_value);
    }
}

/// Fills `averages` with the average of every `step` wide block of `rows`.
#[allow(
    clippy::cast_precision_loss,
    reason = "blocks hold far fewer than 2^24 values"
)]
fn average_blocks<'rows>(
    averages: &mut [f32],
    rows: impl Iterator<Item = &'rows [f32]>,
    step: usize,
) {
    let mut counts = vec![0_usize; averages.len()];
    for row_values in rows {
        add_blocks(averages, &mut counts, row_values, step);
    }
    for (average, count) in averages.iter_mut().zip(counts) {
        *average /= count as f32;
    }
}

fn add_blocks(sums: &mut [f32], counts: &mut [usize], row_values: &[f32], step: usize) {
    let blocks = row_values
        .chunks(step)
        .zip(sums.iter_mut().zip(counts.iter_mut()));
    for (block, (sum, count)) in blocks {
        *sum += block.iter().sum::<f32>();
        *count += block.len();
    }
}

/// Where an enlarged position falls between two values of the reduced plane.
struct Tap {
    before: usize,
    after: usize,
    progress: f32,
}

impl Tap {
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        clippy::cast_precision_loss,
        reason = "positions are small and clamped to the plane"
    )]
    fn new(position: usize, step: usize, reduced_length: usize) -> Self {
        let last = (reduced_length - 1) as f32;
        let reduced_position = (((position as f32 + 0.5) / step as f32) - 0.5).clamp(0.0, last);
        let before = reduced_position.floor() as usize;
        Self {
            before,
            after: (before + 1).min(reduced_length - 1),
            progress: reduced_position - reduced_position.floor(),
        }
    }
}

fn enlarge_row(
    row_values: &mut [f32],
    (upper, lower, row_progress): (&[f32], &[f32], f32),
    column_taps: &[Tap],
) {
    for (value, tap) in row_values.iter_mut().zip(column_taps) {
        let top = upper[tap.before] + (upper[tap.after] - upper[tap.before]) * tap.progress;
        let bottom = lower[tap.before] + (lower[tap.after] - lower[tap.before]) * tap.progress;
        *value = top + (bottom - top) * row_progress;
    }
}

/// The half width of the boxes whose three passes spread values about as far as
/// a Gaussian of standard deviation `radius_pixels`.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the value is rounded and at least one"
)]
fn box_half_width(radius_pixels: f64) -> usize {
    let box_width = (4.0 * radius_pixels * radius_pixels + 1.0).sqrt();
    ((box_width - 1.0) / 2.0).round().max(1.0) as usize
}

/// Runs every pass across one row, in place.
#[allow(clippy::cast_precision_loss, reason = "box widths are far below 2^24")]
fn blur_row(row_values: &mut [f32], half_width: usize) {
    let box_width = (2 * half_width + 1) as f32;
    let mut padded = Vec::with_capacity(row_values.len() + 2 * half_width + 2);
    for _ in 0..PASS_COUNT {
        pad_row(&mut padded, row_values, half_width);
        let mut sum: f32 = padded[1..=2 * half_width + 1].iter().sum();
        let leaving = padded.iter();
        let entering = padded[2 * half_width + 2..].iter();
        for ((value, entering), leaving) in row_values.iter_mut().zip(entering).zip(leaving.skip(1))
        {
            *value = sum / box_width;
            sum += entering - leaving;
        }
    }
}

/// Fills `padded` with `row_values` and `half_width + 1` more values on each
/// side, so the running sum never reads past the ends.
///
/// The values past an end mirror those before it. Repeating the edge value
/// instead would give that single value, and its noise, as much weight as a
/// whole neighborhood, and effects that compare a pixel with its surroundings
/// would then show a noisy band along the edges of the image.
fn pad_row(padded: &mut Vec<f32>, row_values: &[f32], half_width: usize) {
    let margin = (half_width + 1).cast_signed();
    let length = row_values.len().cast_signed();
    padded.clear();
    padded.extend(
        (-margin..length + margin).map(|index| row_values[mirrored(index, row_values.len())]),
    );
}

/// The index that `index`, which may lie past either end of `length` values,
/// mirrors to: −1 is 1 and `length` is `length − 2`.
fn mirrored(index: isize, length: usize) -> usize {
    let last = length.cast_signed() - 1;
    let reflected = if index > last {
        2 * last - index
    } else {
        index.abs()
    };
    reflected.clamp(0, last.max(0)).cast_unsigned()
}

/// Runs every pass down the columns. The columns are split into strips, each
/// copied into its own buffer so the strips can be blurred at the same time.
fn blur_columns(values: &[f32], width: usize, half_width: usize) -> Vec<f32> {
    let height = values.len() / width;
    let processor_count = thread::available_parallelism().map_or(1, usize::from);
    let strip_width = width.div_ceil(processor_count);
    let strip_count = width.div_ceil(strip_width);
    let mut strips = vec![0.0; strip_count * strip_width * height];
    for_each_row_together(&mut strips, strip_width * height, |strip, strip_values| {
        copy_strip(values, width, strip * strip_width, strip_values);
        let blurred = blur_columns_of(strip_values, strip_width, half_width);
        strip_values.copy_from_slice(&blurred);
    });
    let mut blurred = vec![0.0; values.len()];
    let strip_starts = (0..width).step_by(strip_width);
    for (start, strip_values) in strip_starts.zip(strips.chunks_exact(strip_width * height)) {
        paste_strip(strip_values, strip_width, start, &mut blurred, width);
    }
    blurred
}

/// Copies the columns of `values` from `start` into `strip_values`, a narrower
/// plane; columns past the right edge of `values` are left as they are.
fn copy_strip(values: &[f32], width: usize, start: usize, strip_values: &mut [f32]) {
    let strip_width = strip_values.len() / (values.len() / width);
    let copied = strip_width.min(width - start);
    let rows = values
        .chunks_exact(width)
        .zip(strip_values.chunks_exact_mut(strip_width));
    for (row_values, strip_row) in rows {
        strip_row[..copied].copy_from_slice(&row_values[start..start + copied]);
    }
}

/// Copies a strip back into its columns of `values`, from `start`.
fn paste_strip(
    strip_values: &[f32],
    strip_width: usize,
    start: usize,
    values: &mut [f32],
    width: usize,
) {
    let copied = strip_width.min(width - start);
    let rows = values
        .chunks_exact_mut(width)
        .zip(strip_values.chunks_exact(strip_width));
    for (row_values, strip_row) in rows {
        row_values[start..start + copied].copy_from_slice(&strip_row[..copied]);
    }
}

/// Runs every pass down the columns of one plane, keeping one running sum per column.
fn blur_columns_of(values: &[f32], width: usize, half_width: usize) -> Vec<f32> {
    let mut source = values.to_vec();
    let mut blurred = vec![0.0; values.len()];
    for _ in 0..PASS_COUNT {
        blur_columns_once(&source, &mut blurred, width, half_width);
        std::mem::swap(&mut source, &mut blurred);
    }
    source
}

#[allow(clippy::cast_precision_loss, reason = "box widths are far below 2^24")]
fn blur_columns_once(source: &[f32], blurred: &mut [f32], width: usize, half_width: usize) {
    let height = source.len() / width;
    let row = |index: isize| &source[mirrored(index, height) * width..][..width];
    let box_width = (2 * half_width + 1) as f32;
    let half = half_width.cast_signed();
    let mut sums = vec![0.0; width];
    (-half..=half).for_each(|offset| add_row(&mut sums, row(offset), &[]));
    for (index, blurred_row) in (0..).zip(blurred.chunks_exact_mut(width)) {
        for (value, sum) in blurred_row.iter_mut().zip(&sums) {
            *value = sum / box_width;
        }
        add_row(&mut sums, row(index + half + 1), row(index - half));
    }
}

/// Adds `entering` to `sums` and takes `leaving` away, where given.
fn add_row(sums: &mut [f32], entering: &[f32], leaving: &[f32]) {
    for (sum, value) in sums.iter_mut().zip(entering) {
        *sum += value;
    }
    for (sum, value) in sums.iter_mut().zip(leaving) {
        *sum -= value;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plane(width: usize, height: usize, value: impl Fn(usize, usize) -> f32) -> Plane {
        let values = (0..height)
            .flat_map(|row| (0..width).map(move |column| (column, row)))
            .map(|(column, row)| value(column, row))
            .collect();
        Plane {
            width,
            height,
            values,
        }
    }

    #[test]
    fn a_flat_plane_stays_flat() {
        let flat = plane(9, 5, |_, _| 0.25);
        let blurred = flat.blurred(3.0);
        assert!(
            blurred
                .values
                .iter()
                .all(|value| (value - 0.25).abs() < 1e-6)
        );
    }

    #[test]
    fn a_point_spreads_evenly_and_keeps_its_total() {
        let point = plane(
            41,
            41,
            |column, row| if (column, row) == (20, 20) { 1.0 } else { 0.0 },
        );
        let blurred = point.blurred(3.0);
        let total: f32 = blurred.values.iter().sum();
        assert!((total - 1.0).abs() < 1e-4, "total {total}");
        let at = |column: usize, row: usize| blurred.values[row * 41 + column];
        assert!((at(17, 20) - at(23, 20)).abs() < 1e-6 && (at(20, 17) - at(17, 20)).abs() < 1e-6);
        assert!(at(20, 20) > at(23, 20));
    }

    #[test]
    fn indices_past_the_ends_mirror_without_repeating_the_edge() {
        let mirrored_indices: Vec<usize> = (-3..8).map(|index| mirrored(index, 5)).collect();
        assert_eq!(mirrored_indices, [3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1]);
        assert_eq!(mirrored(-2, 1), 0);
    }

    #[test]
    fn reducing_averages_blocks_and_enlarging_blends_back() {
        let ramp = plane(5, 3, |column, _| f32::from(u8::try_from(column).unwrap()));
        let reduced = ramp.reduced(2);
        assert_eq!((reduced.width, reduced.height), (3, 2));
        assert_eq!(&reduced.values[..3], &[0.5, 2.5, 4.0]);
        let enlarged = reduced.enlarged(2, (5, 3));
        assert_eq!((enlarged.width, enlarged.height), (5, 3));
        assert!((enlarged.values[0] - 0.5).abs() < 1e-6 && (enlarged.values[2] - 2.0).abs() < 1e-6);
    }
}
