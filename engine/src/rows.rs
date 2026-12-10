//! Working on the rows of an image on every processor at once.
//!
//! Most effects compute each row without looking at the others' results, so
//! the rows are split into one band per processor and the bands run together.

use std::thread::{self, Scope};

use crate::working_image::WorkingImage;

/// One pixel: red, green, blue and alpha, as fractions.
pub type Pixel = [f32; 4];

/// Calls `update_row` with the index and the values of every row of `values`,
/// which holds rows of `row_length` values each, one after the other.
pub fn for_each_row_together<Value, Update>(
    values: &mut [Value],
    row_length: usize,
    update_row: Update,
) where
    Value: Send,
    Update: Fn(usize, &mut [Value]) + Sync,
{
    if row_length == 0 || values.is_empty() {
        return;
    }
    let row_count = values.len() / row_length;
    let processor_count = thread::available_parallelism().map_or(1, usize::from);
    let band_rows = row_count.div_ceil(processor_count).max(1);
    let bands = values
        .chunks_mut(band_rows * row_length)
        .zip((0..).step_by(band_rows));
    let update_row = &update_row;
    thread::scope(|scope| spawn_bands(scope, bands, row_length, update_row));
}

/// Calls `update` with the column, the row and the value of every pixel.
pub fn for_each_pixel_together<Update>(pixels: &mut WorkingImage, update: Update)
where
    Update: Fn(u32, u32, &mut Pixel) + Sync,
{
    let width = pixels.width() as usize;
    let (pixel_values, _) = pixels.as_chunks_mut::<4>();
    for_each_row_together(pixel_values, width, |row, row_pixels| {
        update_pixel_row(u32::try_from(row).unwrap_or(u32::MAX), row_pixels, &update);
    });
}

fn update_pixel_row(row: u32, row_pixels: &mut [Pixel], update: &impl Fn(u32, u32, &mut Pixel)) {
    for (column, pixel) in (0..).zip(row_pixels) {
        update(column, row, pixel);
    }
}

/// Replaces the red, green and blue levels of `pixel` by `update(level)`,
/// keeping its alpha.
pub fn update_color_channels(pixel: &mut Pixel, update: impl Fn(f32) -> f32) {
    for channel in pixel.iter_mut().take(3) {
        *channel = update(*channel);
    }
}

fn spawn_bands<'scope, 'env, Value, Update>(
    scope: &'scope Scope<'scope, 'env>,
    bands: impl Iterator<Item = (&'env mut [Value], usize)>,
    row_length: usize,
    update_row: &'env Update,
) where
    Value: Send + 'env,
    Update: Fn(usize, &mut [Value]) + Sync,
{
    for (band, first_row) in bands {
        scope.spawn(move || update_band(band, first_row, row_length, update_row));
    }
}

fn update_band<Value, Update>(
    band: &mut [Value],
    first_row: usize,
    row_length: usize,
    update_row: &Update,
) where
    Update: Fn(usize, &mut [Value]),
{
    for (offset, row) in band.chunks_mut(row_length).enumerate() {
        update_row(first_row + offset, row);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_row_is_visited_once_with_its_index() {
        let mut values = vec![0_usize; 7 * 3];
        for_each_row_together(&mut values, 3, |row, row_values| row_values.fill(row + 1));
        let expected: Vec<usize> = (1..=7).flat_map(|row| [row; 3]).collect();
        assert_eq!(values, expected);
    }
}
