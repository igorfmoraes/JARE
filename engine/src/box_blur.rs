//! A fast blur close to a Gaussian one: three box blurs in a row, across and
//! then down. Each box blur keeps a running sum, so it costs the same whatever
//! its radius.

use std::thread;

use image::RgbaImage;

use crate::rows::{Pixel, for_each_row_together};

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
    pub fn from_pixels(pixels: &RgbaImage, measure: impl Fn(Pixel) -> f32 + Sync) -> Self {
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

/// Fills `padded` with `row_values` and `half_width + 1` copies of each edge value
/// on its side, so the running sum never reads past the ends.
fn pad_row(padded: &mut Vec<f32>, row_values: &[f32], half_width: usize) {
    let (first, last) = (row_values[0], row_values[row_values.len() - 1]);
    padded.clear();
    padded.extend(std::iter::repeat_n(first, half_width + 1));
    padded.extend_from_slice(row_values);
    padded.extend(std::iter::repeat_n(last, half_width + 1));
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
    let row = |index: usize| &source[index.min(height - 1) * width..][..width];
    let box_width = (2 * half_width + 1) as f32;
    let mut sums = row(0)
        .iter()
        .map(|value| value * (half_width + 1) as f32)
        .collect::<Vec<_>>();
    (1..=half_width).for_each(|offset| add_row(&mut sums, row(offset), &[]));
    for (index, blurred_row) in blurred.chunks_exact_mut(width).enumerate() {
        for (value, sum) in blurred_row.iter_mut().zip(&sums) {
            *value = sum / box_width;
        }
        add_row(
            &mut sums,
            row(index + half_width + 1),
            row(index.saturating_sub(half_width)),
        );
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
}
