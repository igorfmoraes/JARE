//! Flipping, turning, straightening and cropping the image.
//!
//! The image is flipped first, then turned clockwise by quarter turns, then
//! straightened by a small angle, then cropped. Straightening keeps the size
//! of the turned image: the picture is enlarged just enough that no empty
//! corners show, so a crop means the same thing at any angle. The straightened
//! image, before cropping, is called the canvas.
//!
//! Instead of transforming the full-size image for every render, the part of
//! the result that is asked for is traced back to the pixels of the original
//! image: only those are scaled down, and the small result is then flipped,
//! turned and straightened. See [`crate::transformed_render`].

use image::imageops;
use serde::Deserialize;

use crate::protocol::Region;
use crate::working_image::WorkingImage;

/// How the image is flipped, turned and cropped.
#[derive(Debug, Deserialize, PartialEq, Clone, Copy, Default)]
#[serde(default)]
pub struct Geometry {
    /// Mirrors the original image left to right, before turning it.
    pub flip_horizontal: bool,
    /// Mirrors the original image top to bottom, before turning it.
    pub flip_vertical: bool,
    /// How many times the flipped image is turned a quarter clockwise.
    pub quarter_turns: u8,
    /// How far the turned image is turned clockwise to straighten it, from −45 to +45.
    pub straighten_degrees: f64,
    /// The part of the canvas to keep. All of it when absent.
    pub crop: Option<Crop>,
}

/// A rectangle of the canvas, in fractions of its width and height.
#[derive(Debug, Deserialize, PartialEq, Clone, Copy)]
pub struct Crop {
    /// The distance from the left edge, from 0 to 1.
    pub left: f64,
    /// The distance from the top edge, from 0 to 1.
    pub top: f64,
    /// The width, from 0 to 1.
    pub width: f64,
    /// The height, from 0 to 1.
    pub height: f64,
}

impl Geometry {
    /// The size of the final image, made from an original of `source_size_pixels`.
    #[must_use]
    pub fn output_size(&self, source_size_pixels: (u32, u32)) -> (u32, u32) {
        let crop = self.crop_region(self.turned_size(source_size_pixels));
        (crop.width_pixels, crop.height_pixels)
    }

    /// The rectangle of the canvas that ends up in `region` of the final image,
    /// or the whole final image when `region` is `None`.
    ///
    /// # Errors
    ///
    /// Returns a description of the problem when the region is empty or not
    /// inside the final image.
    pub fn canvas_region(
        &self,
        source_size_pixels: (u32, u32),
        region: Option<Region>,
    ) -> Result<Region, String> {
        let crop = self.crop_region(self.turned_size(source_size_pixels));
        let region = region.unwrap_or_else(|| whole((crop.width_pixels, crop.height_pixels)));
        if !fits_inside(region, (crop.width_pixels, crop.height_pixels)) {
            return Err(format!(
                "The region {region:?} is not inside the {}×{} image",
                crop.width_pixels, crop.height_pixels
            ));
        }
        Ok(Region {
            x_pixels: region.x_pixels + crop.x_pixels,
            y_pixels: region.y_pixels + crop.y_pixels,
            ..region
        })
    }

    /// The rectangle of the original image that ends up in `rectangle` of the
    /// turned image.
    #[must_use]
    pub fn turned_to_source(&self, rectangle: Region, source_size_pixels: (u32, u32)) -> Region {
        let turned_size = self.turned_size(source_size_pixels);
        let (in_flipped_image, flipped_size) = (0..self.turns())
            .fold((rectangle, turned_size), |(rectangle, size), _| {
                undo_quarter_turn(rectangle, size)
            });
        self.undo_flips(in_flipped_image, flipped_size)
    }

    /// The bounds to scale the original's rectangle into, so that once turned
    /// it fits `bounds_pixels`.
    #[must_use]
    pub fn source_bounds(&self, bounds_pixels: (u32, u32)) -> (u32, u32) {
        self.turned_size(bounds_pixels)
    }

    /// Flips and turns a render of the original image's rectangle into the
    /// final orientation.
    #[must_use]
    pub fn orient(&self, mut pixels: WorkingImage) -> WorkingImage {
        if self.flip_horizontal {
            imageops::flip_horizontal_in_place(&mut pixels);
        }
        if self.flip_vertical {
            imageops::flip_vertical_in_place(&mut pixels);
        }
        match self.turns() {
            1 => imageops::rotate90(&pixels),
            2 => imageops::rotate180(&pixels),
            3 => imageops::rotate270(&pixels),
            _ => pixels,
        }
    }

    fn turns(&self) -> u8 {
        self.quarter_turns % 4
    }

    /// The size of an image of `(width_pixels, height_pixels)` once turned.
    #[must_use]
    pub fn turned_size(&self, (width_pixels, height_pixels): (u32, u32)) -> (u32, u32) {
        if self.turns() % 2 == 1 {
            (height_pixels, width_pixels)
        } else {
            (width_pixels, height_pixels)
        }
    }

    fn crop_region(&self, turned_size_pixels: (u32, u32)) -> Region {
        let Some(crop) = self.crop else {
            return whole(turned_size_pixels);
        };
        let (x_pixels, width_pixels) = crop_span(crop.left, crop.width, turned_size_pixels.0);
        let (y_pixels, height_pixels) = crop_span(crop.top, crop.height, turned_size_pixels.1);
        Region {
            x_pixels,
            y_pixels,
            width_pixels,
            height_pixels,
        }
    }

    fn undo_flips(&self, rectangle: Region, (width_pixels, height_pixels): (u32, u32)) -> Region {
        let mut unflipped = rectangle;
        if self.flip_horizontal {
            unflipped.x_pixels = width_pixels - rectangle.x_pixels - rectangle.width_pixels;
        }
        if self.flip_vertical {
            unflipped.y_pixels = height_pixels - rectangle.y_pixels - rectangle.height_pixels;
        }
        unflipped
    }
}

/// Where a rectangle of an image turned a quarter clockwise lies in the image
/// before the turn, and the size of that image.
fn undo_quarter_turn(
    rectangle: Region,
    (turned_width_pixels, turned_height_pixels): (u32, u32),
) -> (Region, (u32, u32)) {
    let before_turn = Region {
        x_pixels: rectangle.y_pixels,
        y_pixels: turned_width_pixels - rectangle.x_pixels - rectangle.width_pixels,
        width_pixels: rectangle.height_pixels,
        height_pixels: rectangle.width_pixels,
    };
    (before_turn, (turned_height_pixels, turned_width_pixels))
}

/// The first pixel and the pixel count of a crop along one side of the image,
/// rounded to whole pixels, never empty and never outside the image.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the values are clamped to the image's length before the conversion"
)]
fn crop_span(start_fraction: f64, length_fraction: f64, length_pixels: u32) -> (u32, u32) {
    let length = f64::from(length_pixels);
    let start = (start_fraction * length).round().clamp(0.0, length - 1.0) as u32;
    let end = ((start_fraction + length_fraction) * length)
        .round()
        .clamp(0.0, length) as u32;
    (start, end.saturating_sub(start).max(1))
}

fn whole((width_pixels, height_pixels): (u32, u32)) -> Region {
    Region {
        x_pixels: 0,
        y_pixels: 0,
        width_pixels,
        height_pixels,
    }
}

fn fits_inside(region: Region, (width_pixels, height_pixels): (u32, u32)) -> bool {
    let right_edge = u64::from(region.x_pixels) + u64::from(region.width_pixels);
    let bottom_edge = u64::from(region.y_pixels) + u64::from(region.height_pixels);
    region.width_pixels > 0
        && region.height_pixels > 0
        && right_edge <= u64::from(width_pixels)
        && bottom_edge <= u64::from(height_pixels)
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::working_image::{eight_bit_levels, from_levels};

    const SOURCE_SIZE: (u32, u32) = (4, 2);

    fn region(x_pixels: u32, y_pixels: u32, width_pixels: u32, height_pixels: u32) -> Region {
        Region {
            x_pixels,
            y_pixels,
            width_pixels,
            height_pixels,
        }
    }

    /// Every pixel of a 4×2 image has a different red level: 10 × column + row.
    fn numbered_pixels() -> RgbaImage {
        RgbaImage::from_fn(SOURCE_SIZE.0, SOURCE_SIZE.1, |column, row| {
            let level = u8::try_from(10 * column + row).unwrap();
            Rgba([level, 0, 0, 255])
        })
    }

    /// Renders the whole final image the way the worker does, at full size,
    /// for geometries without straightening.
    fn render(geometry: Geometry, final_region: Option<Region>) -> RgbaImage {
        let canvas = geometry.canvas_region(SOURCE_SIZE, final_region).unwrap();
        let source = geometry.turned_to_source(canvas, SOURCE_SIZE);
        let pixels = imageops::crop_imm(
            &numbered_pixels(),
            source.x_pixels,
            source.y_pixels,
            source.width_pixels,
            source.height_pixels,
        )
        .to_image();
        eight_bit_levels(&geometry.orient(from_levels(&pixels)))
    }

    fn red_levels(pixels: &RgbaImage) -> Vec<u8> {
        pixels.pixels().map(|pixel| pixel.0[0]).collect()
    }

    #[test]
    fn no_geometry_keeps_the_image() {
        let geometry = Geometry::default();
        assert_eq!(geometry.output_size(SOURCE_SIZE), SOURCE_SIZE);
        assert_eq!(
            red_levels(&render(geometry, None)),
            [0, 10, 20, 30, 1, 11, 21, 31]
        );
    }

    #[test]
    fn a_quarter_turn_puts_the_left_column_on_top() {
        let geometry = Geometry {
            quarter_turns: 1,
            ..Geometry::default()
        };
        assert_eq!(geometry.output_size(SOURCE_SIZE), (2, 4));
        assert_eq!(
            red_levels(&render(geometry, None)),
            [1, 0, 11, 10, 21, 20, 31, 30]
        );
    }

    #[test]
    fn three_quarter_turns_put_the_right_column_on_top() {
        let geometry = Geometry {
            quarter_turns: 3,
            ..Geometry::default()
        };
        assert_eq!(
            red_levels(&render(geometry, None)),
            [30, 31, 20, 21, 10, 11, 0, 1]
        );
    }

    #[test]
    fn flipping_mirrors_the_image() {
        let geometry = Geometry {
            flip_horizontal: true,
            flip_vertical: true,
            ..Geometry::default()
        };
        assert_eq!(
            red_levels(&render(geometry, None)),
            [31, 21, 11, 1, 30, 20, 10, 0]
        );
    }

    #[test]
    fn a_region_of_a_turned_and_flipped_image_shows_the_same_pixels_as_the_whole() {
        let geometry = Geometry {
            flip_horizontal: true,
            quarter_turns: 1,
            ..Geometry::default()
        };
        let whole_image = render(geometry, None);
        let part = render(geometry, Some(region(1, 1, 1, 2)));
        assert_eq!(
            red_levels(&part),
            [
                whole_image.get_pixel(1, 1).0[0],
                whole_image.get_pixel(1, 2).0[0]
            ]
        );
    }

    #[test]
    fn cropping_keeps_a_rectangle_of_the_turned_image() {
        let geometry = Geometry {
            quarter_turns: 2,
            crop: Some(Crop {
                left: 0.25,
                top: 0.5,
                width: 0.5,
                height: 0.5,
            }),
            ..Geometry::default()
        };
        assert_eq!(geometry.output_size(SOURCE_SIZE), (2, 1));
        assert_eq!(red_levels(&render(geometry, None)), [20, 10]);
    }

    #[test]
    fn a_crop_is_never_empty() {
        let geometry = Geometry {
            crop: Some(Crop {
                left: 1.0,
                top: 0.0,
                width: 0.0,
                height: 1.0,
            }),
            ..Geometry::default()
        };
        assert_eq!(geometry.output_size(SOURCE_SIZE), (1, 2));
    }

    #[test]
    fn a_region_outside_the_final_image_is_refused() {
        let geometry = Geometry {
            quarter_turns: 1,
            ..Geometry::default()
        };
        assert!(
            geometry
                .canvas_region(SOURCE_SIZE, Some(region(0, 0, 3, 1)))
                .is_err()
        );
    }

    #[test]
    fn bounds_turn_with_the_image() {
        let geometry = Geometry {
            quarter_turns: 3,
            ..Geometry::default()
        };
        assert_eq!(geometry.source_bounds((1920, 1080)), (1080, 1920));
    }
}
