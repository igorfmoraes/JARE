//! Straightening: turning the image by a small angle, enlarged just enough that
//! the canvas, which keeps the image's size, has no empty corners.

use std::thread;

use image::{Rgba, RgbaImage};

use crate::protocol::Region;

/// Angles smaller than this leave the image as it is.
const SMALLEST_ANGLE_DEGREES: f64 = 1e-3;
const CHANNEL_COUNT: usize = 4;
/// Above this share of the turned image, the whole of it is rendered instead
/// of just the part needed. The whole image is what every angle needs, so it
/// stays remembered while a slider moves.
const WHOLE_IMAGE_SHARE: f64 = 0.5;

/// How one angle maps the canvas onto the turned image.
pub struct Straightening {
    cosine: f64,
    sine: f64,
    enlargement: f64,
    center: (f64, f64),
    turned_size_pixels: (u32, u32),
}

impl Straightening {
    /// The straightening by `degrees` clockwise of an image of
    /// `turned_size_pixels`, or `None` when the angle is too small to matter.
    #[must_use]
    pub fn new(degrees: f64, turned_size_pixels: (u32, u32)) -> Option<Self> {
        if degrees.abs() < SMALLEST_ANGLE_DEGREES {
            return None;
        }
        let (sine, cosine) = degrees.to_radians().sin_cos();
        let (width, height) = (
            f64::from(turned_size_pixels.0),
            f64::from(turned_size_pixels.1),
        );
        let longer_to_shorter = width.max(height) / width.min(height);
        Some(Self {
            cosine,
            sine,
            enlargement: cosine + longer_to_shorter * sine.abs(),
            center: (width / 2.0, height / 2.0),
            turned_size_pixels,
        })
    }

    /// The rectangle of the turned image a rectangle of the canvas shows, with
    /// a pixel to spare for smooth sampling, and never outside the image.
    #[must_use]
    pub fn turned_region(&self, canvas: Region) -> Region {
        let corners = corners(canvas).map(|corner| self.canvas_to_turned(corner));
        let left = corners
            .iter()
            .map(|corner| corner.0)
            .fold(f64::INFINITY, f64::min);
        let right = corners
            .iter()
            .map(|corner| corner.0)
            .fold(f64::NEG_INFINITY, f64::max);
        let top = corners
            .iter()
            .map(|corner| corner.1)
            .fold(f64::INFINITY, f64::min);
        let bottom = corners
            .iter()
            .map(|corner| corner.1)
            .fold(f64::NEG_INFINITY, f64::max);
        let (width_pixels, height_pixels) = self.turned_size_pixels;
        let (x_pixels, right_pixels) = pixel_span(left, right, width_pixels);
        let (y_pixels, bottom_pixels) = pixel_span(top, bottom, height_pixels);
        let region = Region {
            x_pixels,
            y_pixels,
            width_pixels: right_pixels - x_pixels,
            height_pixels: bottom_pixels - y_pixels,
        };
        let share = f64::from(region.width_pixels) * f64::from(region.height_pixels)
            / (f64::from(width_pixels) * f64::from(height_pixels));
        if share > WHOLE_IMAGE_SHARE {
            return whole(self.turned_size_pixels);
        }
        region
    }

    /// How large to render `turned` so that it has as much detail as an
    /// output of `output_size_pixels` showing `canvas` needs.
    #[must_use]
    pub fn turned_bounds(
        &self,
        canvas: Region,
        output_size_pixels: (u32, u32),
        turned: Region,
    ) -> (u32, u32) {
        let output_pixels_per_canvas_pixel =
            f64::from(output_size_pixels.0) / f64::from(canvas.width_pixels);
        // The whole image is rendered at the same density as when the image is
        // not straightened, so the remembered render can be used again.
        let is_whole = turned == whole(self.turned_size_pixels);
        let density = if is_whole {
            output_pixels_per_canvas_pixel
        } else {
            output_pixels_per_canvas_pixel * self.enlargement
        };
        (
            pixel_count(f64::from(turned.width_pixels) * density),
            pixel_count(f64::from(turned.height_pixels) * density),
        )
    }

    /// Draws the output: every output pixel shows the point of `canvas` it
    /// covers, sampled smoothly from `pixels`, a render of `turned`.
    ///
    /// Output pixels do not depend on each other, so horizontal bands of the
    /// output are drawn at the same time, one per processor.
    #[must_use]
    pub fn resample(
        &self,
        canvas: Region,
        output_size_pixels: (u32, u32),
        turned: Region,
        pixels: &RgbaImage,
    ) -> RgbaImage {
        let mapping = OutputMapping {
            straightening: self,
            canvas,
            canvas_step: (
                f64::from(canvas.width_pixels) / f64::from(output_size_pixels.0),
                f64::from(canvas.height_pixels) / f64::from(output_size_pixels.1),
            ),
            turned,
            render_scale: (
                f64::from(pixels.width()) / f64::from(turned.width_pixels),
                f64::from(pixels.height()) / f64::from(turned.height_pixels),
            ),
            pixels,
        };
        let mut output = RgbaImage::new(output_size_pixels.0, output_size_pixels.1);
        let row_bytes = output_size_pixels.0 as usize * CHANNEL_COUNT;
        let band_rows = rows_per_band(output_size_pixels.1);
        let mapping = &mapping;
        let bands = output
            .chunks_mut(row_bytes * band_rows)
            .zip((0..).step_by(band_rows));
        thread::scope(|scope| draw_bands_together(scope, mapping, bands, row_bytes));
        output
    }

    /// Where a point of the canvas comes from in the turned image: turned back
    /// around the center, and shrunk by the enlargement.
    fn canvas_to_turned(&self, (left, top): (f64, f64)) -> (f64, f64) {
        let (offset_left, offset_top) = (left - self.center.0, top - self.center.1);
        (
            self.center.0 + (offset_left * self.cosine + offset_top * self.sine) / self.enlargement,
            self.center.1 + (offset_top * self.cosine - offset_left * self.sine) / self.enlargement,
        )
    }
}

/// How output pixels map to pixels of the turned render.
struct OutputMapping<'mapping> {
    straightening: &'mapping Straightening,
    canvas: Region,
    canvas_step: (f64, f64),
    turned: Region,
    render_scale: (f64, f64),
    pixels: &'mapping RgbaImage,
}

impl OutputMapping<'_> {
    /// Fills `band`, whole rows of the output starting at `first_row`.
    fn draw_band(&self, band: &mut [u8], first_row: u32, row_bytes: usize) {
        let (band_pixels, _) = band.as_chunks_mut::<CHANNEL_COUNT>();
        let row_pixels = row_bytes / CHANNEL_COUNT;
        for (index, pixel) in band_pixels.iter_mut().enumerate() {
            let column = u32::try_from(index % row_pixels).unwrap_or(u32::MAX);
            let row = first_row + u32::try_from(index / row_pixels).unwrap_or(u32::MAX);
            *pixel = self.output_pixel(column, row).0;
        }
    }

    fn output_pixel(&self, column: u32, row: u32) -> Rgba<u8> {
        let canvas_point = (
            f64::from(self.canvas.x_pixels) + (f64::from(column) + 0.5) * self.canvas_step.0,
            f64::from(self.canvas.y_pixels) + (f64::from(row) + 0.5) * self.canvas_step.1,
        );
        let (turned_left, turned_top) = self.straightening.canvas_to_turned(canvas_point);
        sample(
            self.pixels,
            (turned_left - f64::from(self.turned.x_pixels)) * self.render_scale.0 - 0.5,
            (turned_top - f64::from(self.turned.y_pixels)) * self.render_scale.1 - 0.5,
        )
    }
}

/// Starts one thread per band; the scope waits for all of them.
fn draw_bands_together<'scope, 'env>(
    scope: &'scope thread::Scope<'scope, 'env>,
    mapping: &'env OutputMapping<'env>,
    bands: impl Iterator<Item = (&'env mut [u8], u32)>,
    row_bytes: usize,
) {
    for (band, first_row) in bands {
        scope.spawn(move || mapping.draw_band(band, first_row, row_bytes));
    }
}

/// Enough rows per band to give every processor one band.
fn rows_per_band(height_pixels: u32) -> usize {
    let processor_count = thread::available_parallelism().map_or(1, usize::from);
    (height_pixels as usize).div_ceil(processor_count).max(1)
}

fn corners(region: Region) -> [(f64, f64); 4] {
    let left = f64::from(region.x_pixels);
    let top = f64::from(region.y_pixels);
    let right = left + f64::from(region.width_pixels);
    let bottom = top + f64::from(region.height_pixels);
    [(left, top), (right, top), (left, bottom), (right, bottom)]
}

fn whole((width_pixels, height_pixels): (u32, u32)) -> Region {
    Region {
        x_pixels: 0,
        y_pixels: 0,
        width_pixels,
        height_pixels,
    }
}

/// The first pixel and the pixel just past the end of a span, rounded outward
/// with a pixel to spare, inside `0..length_pixels` and never empty.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the values are clamped to the image's length before the conversion"
)]
fn pixel_span(start: f64, end: f64, length_pixels: u32) -> (u32, u32) {
    let length = f64::from(length_pixels);
    let first = (start.floor() - 1.0).clamp(0.0, length - 1.0) as u32;
    let past_end = (end.ceil() + 1.0).clamp(0.0, length) as u32;
    (first, past_end.max(first + 1))
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the value is clamped to at least one pixel, and previews are far below u32::MAX"
)]
fn pixel_count(length: f64) -> u32 {
    length.ceil().max(1.0) as u32
}

/// Blends the four pixels around a point, which may lie between pixels.
/// Points past the edge take the edge's color.
fn sample(pixels: &RgbaImage, left: f64, top: f64) -> Rgba<u8> {
    let (column, column_weight) = split_position(left, pixels.width());
    let (row, row_weight) = split_position(top, pixels.height());
    let next_column = (column + 1).min(pixels.width() - 1);
    let next_row = (row + 1).min(pixels.height() - 1);
    let upper = blend(
        *pixels.get_pixel(column, row),
        *pixels.get_pixel(next_column, row),
        column_weight,
    );
    let lower = blend(
        *pixels.get_pixel(column, next_row),
        *pixels.get_pixel(next_column, next_row),
        column_weight,
    );
    let mut blended = [0; 4];
    for (channel, (upper_value, lower_value)) in
        blended.iter_mut().zip(upper.into_iter().zip(lower))
    {
        *channel = to_level(upper_value + (lower_value - upper_value) * row_weight);
    }
    Rgba(blended)
}

/// The pixel before a position, and how far past it the position lies, from 0 to 1.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the position is clamped to the image before the conversion"
)]
fn split_position(position: f64, length_pixels: u32) -> (u32, f64) {
    let clamped = position.clamp(0.0, f64::from(length_pixels - 1));
    let before = clamped.floor();
    (before as u32, clamped - before)
}

fn blend(first: Rgba<u8>, second: Rgba<u8>, weight: f64) -> [f64; 4] {
    let mut blended = [0.0; 4];
    for (channel, (first_value, second_value)) in
        blended.iter_mut().zip(first.0.into_iter().zip(second.0))
    {
        *channel =
            f64::from(first_value) + (f64::from(second_value) - f64::from(first_value)) * weight;
    }
    blended
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the value is clamped to 0..=255 before the conversion"
)]
fn to_level(value: f64) -> u8 {
    value.round().clamp(0.0, 255.0) as u8
}

#[cfg(test)]
mod tests {
    use super::*;

    const TURNED_SIZE: (u32, u32) = (300, 200);

    #[test]
    fn a_tiny_angle_changes_nothing() {
        assert!(Straightening::new(0.0, TURNED_SIZE).is_none());
    }

    #[test]
    fn the_canvas_corners_always_show_the_image() {
        let angles = [-45.0, -12.5, -0.5, 0.5, 7.0, 45.0];
        let cases = angles
            .into_iter()
            .flat_map(|degrees| corners(whole(TURNED_SIZE)).map(|corner| (degrees, corner)));
        for (degrees, corner) in cases {
            let straightening = Straightening::new(degrees, TURNED_SIZE).unwrap();
            let (left, top) = straightening.canvas_to_turned(corner);
            let inside =
                (-1e-9..=300.0 + 1e-9).contains(&left) && (-1e-9..=200.0 + 1e-9).contains(&top);
            assert!(
                inside,
                "{degrees}°: corner {corner:?} shows ({left}, {top})"
            );
        }
    }

    #[test]
    fn a_positive_angle_turns_the_picture_clockwise() {
        let straightening = Straightening::new(10.0, TURNED_SIZE).unwrap();
        let (_, top) = straightening.canvas_to_turned((250.0, 100.0));
        assert!(
            top < 100.0,
            "right of the center shows what was above it: {top}"
        );
    }

    #[test]
    fn a_large_part_of_the_canvas_renders_the_whole_image() {
        let straightening = Straightening::new(3.0, TURNED_SIZE).unwrap();
        assert_eq!(
            straightening.turned_region(whole(TURNED_SIZE)),
            whole(TURNED_SIZE)
        );
        let small = Region {
            x_pixels: 10,
            y_pixels: 10,
            width_pixels: 20,
            height_pixels: 20,
        };
        assert!(straightening.turned_region(small).width_pixels < 40);
    }

    #[test]
    fn resampling_a_flat_color_keeps_it() {
        let straightening = Straightening::new(20.0, TURNED_SIZE).unwrap();
        let pixels = RgbaImage::from_pixel(150, 100, Rgba([10, 200, 30, 255]));
        let output =
            straightening.resample(whole(TURNED_SIZE), (60, 40), whole(TURNED_SIZE), &pixels);
        assert!(output.pixels().all(|pixel| pixel.0 == [10, 200, 30, 255]));
    }

    #[test]
    fn sampling_between_pixels_blends_them() {
        let pixels = RgbaImage::from_fn(2, 1, |column, _| {
            Rgba([u8::from(column > 0) * 200, 0, 0, 255])
        });
        assert_eq!(sample(&pixels, 0.5, 0.0).0[0], 100);
        assert_eq!(sample(&pixels, 5.0, 0.0).0[0], 200);
    }
}
