//! The image being edited, decoded into memory.

use std::path::Path;

use image::imageops::{self, FilterType};
use image::{DynamicImage, ImageDecoder, ImageReader, ImageResult, RgbaImage};

/// A decoded image, turned upright according to its EXIF orientation.
pub struct Photo {
    pixels: RgbaImage,
}

impl Photo {
    /// Decodes the image file at `path`, recognising the format from its contents.
    ///
    /// # Errors
    ///
    /// Returns an error when the file cannot be read or is not a supported image.
    pub fn open(path: &Path) -> ImageResult<Self> {
        let mut decoder = ImageReader::open(path)?
            .with_guessed_format()?
            .into_decoder()?;
        let orientation = decoder.orientation()?;
        let mut image = DynamicImage::from_decoder(decoder)?;
        image.apply_orientation(orientation);
        Ok(Self {
            pixels: image.into_rgba8(),
        })
    }

    /// The width of the full-size image.
    #[must_use]
    pub fn width_pixels(&self) -> u32 {
        self.pixels.width()
    }

    /// The height of the full-size image.
    #[must_use]
    pub fn height_pixels(&self) -> u32 {
        self.pixels.height()
    }

    /// Scales the image down to fit within the given size, keeping its proportions.
    /// An image that already fits is returned at full size, never scaled up.
    #[must_use]
    pub fn preview(&self, max_width_pixels: u32, max_height_pixels: u32) -> RgbaImage {
        let (width_pixels, height_pixels) = fit_within(
            (self.width_pixels(), self.height_pixels()),
            (max_width_pixels, max_height_pixels),
        );
        if (width_pixels, height_pixels) == self.pixels.dimensions() {
            return self.pixels.clone();
        }
        imageops::resize(
            &self.pixels,
            width_pixels,
            height_pixels,
            FilterType::Triangle,
        )
    }
}

#[cfg(test)]
impl Photo {
    pub fn from_pixels(pixels: RgbaImage) -> Self {
        Self { pixels }
    }
}

fn fit_within(size_pixels: (u32, u32), bounds_pixels: (u32, u32)) -> (u32, u32) {
    let (width, height) = (u64::from(size_pixels.0), u64::from(size_pixels.1));
    let (max_width, max_height) = (u64::from(bounds_pixels.0), u64::from(bounds_pixels.1));
    if width <= max_width && height <= max_height {
        return size_pixels;
    }
    let (fitted_width, fitted_height) = if width * max_height > height * max_width {
        (max_width, rounded_ratio(height * max_width, width))
    } else {
        (rounded_ratio(width * max_height, height), max_height)
    };
    (saturate(fitted_width), saturate(fitted_height))
}

fn rounded_ratio(numerator: u64, denominator: u64) -> u64 {
    ((numerator + denominator / 2) / denominator).max(1)
}

fn saturate(length_pixels: u64) -> u32 {
    u32::try_from(length_pixels).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_an_image_that_already_fits() {
        assert_eq!(fit_within((400, 300), (800, 600)), (400, 300));
    }

    #[test]
    fn fits_a_wide_image_to_the_width() {
        assert_eq!(fit_within((6000, 4000), (1500, 1500)), (1500, 1000));
    }

    #[test]
    fn fits_a_tall_image_to_the_height() {
        assert_eq!(fit_within((4000, 6000), (1500, 1500)), (1000, 1500));
    }

    #[test]
    fn never_shrinks_a_side_to_nothing() {
        assert_eq!(fit_within((10_000, 1), (100, 100)), (100, 1));
    }

    #[test]
    fn preview_scales_the_pixels() {
        let photo = Photo::from_pixels(RgbaImage::from_pixel(8, 4, image::Rgba([255, 0, 0, 255])));
        let preview = photo.preview(4, 4);
        assert_eq!(preview.dimensions(), (4, 2));
        assert_eq!(preview.get_pixel(0, 0), &image::Rgba([255, 0, 0, 255]));
    }
}
