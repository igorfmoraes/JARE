//! The image being edited, decoded into memory.

use std::fmt::Display;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use image::imageops::{self, FilterType};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, RgbaImage};

use crate::protocol::Region;
use crate::raw_photo::{is_camera_raw, open_raw};

/// A decoded image, turned upright according to its EXIF orientation.
pub struct Photo {
    pixels: RgbaImage,
}

impl Photo {
    /// Decodes the image file at `path`, recognising the format from its
    /// contents. Camera RAW files are developed as they are opened.
    ///
    /// # Errors
    ///
    /// Returns a description of the problem when the file cannot be read or is
    /// not a supported image.
    pub fn open(path: &Path) -> Result<Self, String> {
        let reader = ImageReader::open(path)
            .map_err(describe)?
            .with_guessed_format()
            .map_err(describe)?;
        // Many RAW formats are TIFF files underneath; read as a TIFF, even a
        // damaged one would seem to open, showing the small preview inside it.
        let image = match reader.format() {
            None => open_raw(path)?,
            Some(ImageFormat::Tiff) if is_camera_raw(path) => open_raw(path)?,
            Some(_) => decode(reader)?,
        };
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

    /// Cuts out `region`, or takes the whole image when it is `None`, and scales
    /// it down to fit within the given size, keeping its proportions. A region
    /// that already fits is returned at full size, never scaled up.
    ///
    /// # Errors
    ///
    /// Returns a description of the problem when the region is empty or does not
    /// lie entirely inside the image.
    pub fn preview(
        &self,
        region: Option<Region>,
        max_width_pixels: u32,
        max_height_pixels: u32,
    ) -> Result<RgbaImage, String> {
        let region = region.unwrap_or_else(|| self.whole());
        if !self.contains(region) {
            return Err(format!(
                "The region {region:?} is not inside the {}×{} image",
                self.width_pixels(),
                self.height_pixels()
            ));
        }
        let source = imageops::crop_imm(
            &self.pixels,
            region.x_pixels,
            region.y_pixels,
            region.width_pixels,
            region.height_pixels,
        );
        let (width_pixels, height_pixels) = fit_within(
            (region.width_pixels, region.height_pixels),
            (max_width_pixels, max_height_pixels),
        );
        if (width_pixels, height_pixels) == (region.width_pixels, region.height_pixels) {
            return Ok(source.to_image());
        }
        Ok(imageops::resize(
            &*source,
            width_pixels,
            height_pixels,
            FilterType::Triangle,
        ))
    }

    fn whole(&self) -> Region {
        Region {
            x_pixels: 0,
            y_pixels: 0,
            width_pixels: self.width_pixels(),
            height_pixels: self.height_pixels(),
        }
    }

    fn contains(&self, region: Region) -> bool {
        let right_edge = u64::from(region.x_pixels) + u64::from(region.width_pixels);
        let bottom_edge = u64::from(region.y_pixels) + u64::from(region.height_pixels);
        region.width_pixels > 0
            && region.height_pixels > 0
            && right_edge <= u64::from(self.width_pixels())
            && bottom_edge <= u64::from(self.height_pixels())
    }
}

/// Decodes an ordinary image, turned upright according to its EXIF orientation.
fn decode(reader: ImageReader<BufReader<File>>) -> Result<DynamicImage, String> {
    let mut decoder = reader.into_decoder().map_err(describe)?;
    let orientation = decoder.orientation().map_err(describe)?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(describe)?;
    image.apply_orientation(orientation);
    Ok(image)
}

fn describe(problem: impl Display) -> String {
    problem.to_string()
}

#[cfg(test)]
impl Photo {
    pub fn from_pixels(pixels: RgbaImage) -> Self {
        Self { pixels }
    }
}

/// The largest size with the proportions of `size_pixels` that fits within
/// `bounds_pixels`, never larger than `size_pixels` itself and never empty.
#[must_use]
pub fn fit_within(size_pixels: (u32, u32), bounds_pixels: (u32, u32)) -> (u32, u32) {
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

    fn scratch_path(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "jare-engine-photo-test-{}-{name}",
            std::process::id()
        ))
    }

    #[test]
    fn an_ordinary_tiff_still_opens_as_a_tiff() {
        let path = scratch_path("plain.tiff");
        RgbaImage::from_fn(8, 4, red_left_blue_right)
            .save(&path)
            .unwrap();
        let photo = Photo::open(&path);
        std::fs::remove_file(&path).unwrap();
        let photo = photo.unwrap();
        assert_eq!((photo.width_pixels(), photo.height_pixels()), (8, 4));
        assert_eq!(photo.pixels.get_pixel(7, 0), &image::Rgba([0, 0, 255, 255]));
    }

    #[test]
    fn a_file_that_is_no_image_and_no_raw_fails_with_a_description() {
        let path = scratch_path("notes.txt");
        std::fs::write(&path, "not a photo").unwrap();
        let opened = Photo::open(&path);
        std::fs::remove_file(&path).unwrap();
        assert!(opened.is_err_and(|description| !description.is_empty()));
    }

    fn red_left_blue_right(column: u32, _row: u32) -> image::Rgba<u8> {
        if column < 4 {
            image::Rgba([255, 0, 0, 255])
        } else {
            image::Rgba([0, 0, 255, 255])
        }
    }

    fn two_halves() -> Photo {
        Photo::from_pixels(RgbaImage::from_fn(8, 4, red_left_blue_right))
    }

    #[test]
    fn a_region_is_rendered_at_full_size() {
        let region = Region {
            x_pixels: 4,
            y_pixels: 1,
            width_pixels: 2,
            height_pixels: 2,
        };
        let preview = two_halves().preview(Some(region), 100, 100).unwrap();
        assert_eq!(preview.dimensions(), (2, 2));
        assert_eq!(preview.get_pixel(0, 0), &image::Rgba([0, 0, 255, 255]));
    }

    #[test]
    fn a_region_outside_the_image_is_refused() {
        let region = Region {
            x_pixels: 6,
            y_pixels: 0,
            width_pixels: 4,
            height_pixels: 4,
        };
        assert!(two_halves().preview(Some(region), 100, 100).is_err());
    }

    #[test]
    fn an_empty_region_is_refused() {
        let region = Region {
            x_pixels: 0,
            y_pixels: 0,
            width_pixels: 0,
            height_pixels: 4,
        };
        assert!(two_halves().preview(Some(region), 100, 100).is_err());
    }

    #[test]
    fn preview_scales_the_pixels() {
        let photo = Photo::from_pixels(RgbaImage::from_pixel(8, 4, image::Rgba([255, 0, 0, 255])));
        let preview = photo.preview(None, 4, 4).unwrap();
        assert_eq!(preview.dimensions(), (4, 2));
        assert_eq!(preview.get_pixel(0, 0), &image::Rgba([255, 0, 0, 255]));
    }
}
