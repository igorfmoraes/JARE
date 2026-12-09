//! Where a render lies in the final image.
//!
//! Effects that depend on where a pixel is, like a vignette, or on distances,
//! like clarity's blur, are defined on the final full-size image. A preview of
//! the whole image and a zoomed-in region then show the same thing.

use crate::protocol::Region;

/// The part of the final image a render shows, and how large it was rendered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Placement {
    /// The rectangle of the final, full-size image the render shows.
    pub region: Region,
    /// The size of the final, full-size image.
    pub image_size_pixels: (u32, u32),
    /// The size of the render.
    pub output_size_pixels: (u32, u32),
}

impl Placement {
    /// A render of the whole image at full size.
    #[cfg(test)]
    #[must_use]
    pub fn whole_image(image_size_pixels: (u32, u32)) -> Self {
        Self {
            region: Region {
                x_pixels: 0,
                y_pixels: 0,
                width_pixels: image_size_pixels.0,
                height_pixels: image_size_pixels.1,
            },
            image_size_pixels,
            output_size_pixels: image_size_pixels,
        }
    }

    /// How many pixels of the final image one output pixel spans.
    #[must_use]
    pub fn image_pixels_per_output_pixel(&self) -> f64 {
        f64::from(self.region.width_pixels) / f64::from(self.output_size_pixels.0)
    }

    /// The longer side of the final image, which effect sizes are measured against.
    #[must_use]
    pub fn image_long_side_pixels(&self) -> f64 {
        f64::from(self.image_size_pixels.0.max(self.image_size_pixels.1))
    }

    /// Converts a length on the final image to a length on the render.
    #[must_use]
    pub fn in_output_pixels(&self, image_pixels: f64) -> f64 {
        image_pixels / self.image_pixels_per_output_pixel()
    }

    /// The point of the final image at the center of an output pixel.
    #[must_use]
    pub fn image_position(&self, column: u32, row: u32) -> (f64, f64) {
        let (width_scale, height_scale) = (
            f64::from(self.region.width_pixels) / f64::from(self.output_size_pixels.0),
            f64::from(self.region.height_pixels) / f64::from(self.output_size_pixels.1),
        );
        (
            f64::from(self.region.x_pixels) + (f64::from(column) + 0.5) * width_scale,
            f64::from(self.region.y_pixels) + (f64::from(row) + 0.5) * height_scale,
        )
    }
}
