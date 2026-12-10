//! Renders a preview: a region of the final image with every adjustment applied.
//!
//! Effects such as clarity look at a pixel's surroundings. A zoomed-in region
//! is therefore rendered with a margin of its surroundings, developed, and cut
//! back to the region, so its edges look as they do in the whole image.

use image::imageops::crop_imm;

use crate::develop::Development;
use crate::photo::{Photo, fit_within};
use crate::placement::Placement;
use crate::protocol::{PreviewRequest, Region};
use crate::scaled_previews::ScaledPreviews;
use crate::transformed_render::render_region;
use crate::working_image::WorkingImage;

/// Renders and develops the preview `request` asks for.
///
/// # Errors
///
/// Returns a description of the problem when the region is not inside the final image.
pub fn render_developed(
    photo: &Photo,
    scaled_previews: &mut ScaledPreviews,
    request: &PreviewRequest,
) -> Result<WorkingImage, String> {
    let source_size = (photo.width_pixels(), photo.height_pixels());
    let image_size = request.geometry.output_size(source_size);
    let region = request.region.unwrap_or_else(|| whole(image_size));
    let bounds = (request.max_width_pixels, request.max_height_pixels);
    let output_size = fit_within((region.width_pixels, region.height_pixels), bounds);
    let long_side = f64::from(image_size.0.max(image_size.1));
    let development = Development::new(&request.adjustments);
    let padded = pad(
        region,
        development.reach_image_pixels(long_side),
        image_size,
    );
    let padded_bounds = scaled_like(padded, region, output_size);
    let mut pixels = render_region(
        photo,
        scaled_previews,
        &request.geometry,
        Some(padded),
        padded_bounds,
    )?;
    let placement = Placement {
        region: padded,
        image_size_pixels: image_size,
        output_size_pixels: pixels.dimensions(),
    };
    development.apply(&mut pixels, &placement);
    if padded == region {
        return Ok(pixels);
    }
    Ok(cut_to_region(&pixels, padded, region, output_size))
}

fn whole((width_pixels, height_pixels): (u32, u32)) -> Region {
    Region {
        x_pixels: 0,
        y_pixels: 0,
        width_pixels,
        height_pixels,
    }
}

/// `region` grown by `margin_pixels` on every side, kept inside the image.
fn pad(region: Region, margin_pixels: u32, image_size_pixels: (u32, u32)) -> Region {
    let left = region.x_pixels.saturating_sub(margin_pixels);
    let top = region.y_pixels.saturating_sub(margin_pixels);
    let right = (region.x_pixels + region.width_pixels + margin_pixels).min(image_size_pixels.0);
    let bottom = (region.y_pixels + region.height_pixels + margin_pixels).min(image_size_pixels.1);
    Region {
        x_pixels: left,
        y_pixels: top,
        width_pixels: right - left,
        height_pixels: bottom - top,
    }
}

/// The size `padded` renders at when shown at the scale `region` renders at.
fn scaled_like(padded: Region, region: Region, region_output_pixels: (u32, u32)) -> (u32, u32) {
    (
        scale_length(
            padded.width_pixels,
            region_output_pixels.0,
            region.width_pixels,
        ),
        scale_length(
            padded.height_pixels,
            region_output_pixels.1,
            region.height_pixels,
        ),
    )
}

/// `length_pixels × numerator / denominator`, rounded up so the region fits.
fn scale_length(length_pixels: u32, numerator: u32, denominator: u32) -> u32 {
    let scaled = (u64::from(length_pixels) * u64::from(numerator)).div_ceil(u64::from(denominator));
    u32::try_from(scaled).unwrap_or(u32::MAX).max(1)
}

/// The part of `pixels`, a render of `padded`, that shows `region`.
fn cut_to_region(
    pixels: &WorkingImage,
    padded: Region,
    region: Region,
    output_size_pixels: (u32, u32),
) -> WorkingImage {
    let left = scale_offset(
        region.x_pixels - padded.x_pixels,
        pixels.width(),
        padded.width_pixels,
    );
    let top = scale_offset(
        region.y_pixels - padded.y_pixels,
        pixels.height(),
        padded.height_pixels,
    );
    let width = output_size_pixels.0.min(pixels.width() - left);
    let height = output_size_pixels.1.min(pixels.height() - top);
    crop_imm(pixels, left, top, width, height).to_image()
}

/// `offset_pixels × numerator / denominator`, rounded to the nearest pixel.
fn scale_offset(offset_pixels: u32, numerator: u32, denominator: u32) -> u32 {
    let scaled = (u64::from(offset_pixels) * u64::from(numerator) + u64::from(denominator) / 2)
        / u64::from(denominator);
    u32::try_from(scaled).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use image::{DynamicImage, Rgba, RgbaImage};

    use crate::adjustments::Adjustments;
    use crate::geometry::Geometry;
    use crate::working_image::eight_bit_levels;

    use super::*;

    fn region(x_pixels: u32, y_pixels: u32, width_pixels: u32, height_pixels: u32) -> Region {
        Region {
            x_pixels,
            y_pixels,
            width_pixels,
            height_pixels,
        }
    }

    #[test]
    fn padding_stops_at_the_image_edges() {
        assert_eq!(
            pad(region(5, 40, 20, 20), 10, (100, 70)),
            region(0, 30, 35, 40)
        );
    }

    /// The distinct red levels of a dark ramp, three stops brighter.
    fn brightened_dark_ramp_levels(ramp: DynamicImage) -> usize {
        let photo = Photo::from_image(ramp);
        let request = PreviewRequest {
            max_width_pixels: 256,
            max_height_pixels: 1,
            adjustments: Adjustments {
                exposure: 3.0,
                ..Adjustments::default()
            },
            ..PreviewRequest::default()
        };
        let render = render_developed(&photo, &mut ScaledPreviews::default(), &request).unwrap();
        let mut levels: Vec<u8> = eight_bit_levels(&render)
            .pixels()
            .map(|pixel| pixel.0[0])
            .collect();
        levels.dedup();
        levels.len()
    }

    #[test]
    fn brightened_shadows_of_a_sixteen_bit_photo_stay_smooth() {
        let dark_level = |column: u32| column * 4;
        let deep = image::ImageBuffer::from_fn(256, 1, |column, _| {
            let level = u16::try_from(dark_level(column)).unwrap();
            image::Rgb([level, level, level])
        });
        let shallow = DynamicImage::ImageRgb16(deep.clone()).into_rgb8();
        let deep_levels = brightened_dark_ramp_levels(DynamicImage::ImageRgb16(deep));
        let shallow_levels = brightened_dark_ramp_levels(DynamicImage::ImageRgb8(shallow));
        assert!(
            deep_levels > 4 * shallow_levels,
            "{deep_levels} levels from 16 bits, {shallow_levels} from 8"
        );
    }

    fn largest_difference(first: Rgba<u8>, second: Rgba<u8>) -> u8 {
        first
            .0
            .iter()
            .zip(second.0)
            .map(|(level, other_level)| level.abs_diff(other_level))
            .max()
            .unwrap_or(0)
    }

    #[test]
    fn a_region_with_clarity_looks_like_the_whole_image() {
        let photo = Photo::from_pixels(RgbaImage::from_fn(300, 200, |column, row| {
            Rgba([
                u8::try_from((column * 7 + row * 3) % 256).unwrap(),
                90,
                140,
                255,
            ])
        }));
        let request = PreviewRequest {
            max_width_pixels: 300,
            max_height_pixels: 200,
            adjustments: Adjustments {
                clarity: 100.0,
                ..Adjustments::default()
            },
            geometry: Geometry::default(),
            ..PreviewRequest::default()
        };
        let mut scaled_previews = ScaledPreviews::default();
        let mut render = |request: &PreviewRequest| {
            eight_bit_levels(&render_developed(&photo, &mut scaled_previews, request).unwrap())
        };
        let whole_image = render(&request);
        let part = render(&PreviewRequest {
            region: Some(region(120, 80, 40, 30)),
            ..request
        });
        assert_eq!(part.dimensions(), (40, 30));
        for (column, row, pixel) in part.enumerate_pixels() {
            let whole_pixel = whole_image.get_pixel(120 + column, 80 + row);
            assert!(
                largest_difference(*pixel, *whole_pixel) <= 2,
                "at {column}, {row}: {pixel:?} against {whole_pixel:?}"
            );
        }
    }
}
