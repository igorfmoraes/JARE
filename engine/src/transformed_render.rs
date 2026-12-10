//! Renders a region of the final image: traced back through the geometry to
//! the original, scaled down from there, then flipped, turned and straightened.

use crate::geometry::Geometry;
use crate::photo::{Photo, fit_within};
use crate::protocol::Region;
use crate::scaled_previews::ScaledPreviews;
use crate::straighten::Straightening;
use crate::working_image::WorkingImage;

/// Renders `region` of the final image, or all of it, scaled down to fit
/// `bounds_pixels` and never scaled up.
///
/// # Errors
///
/// Returns a description of the problem when the region is not inside the final image.
pub fn render_region(
    photo: &Photo,
    scaled_previews: &mut ScaledPreviews,
    geometry: &Geometry,
    region: Option<Region>,
    bounds_pixels: (u32, u32),
) -> Result<WorkingImage, String> {
    let source_size = (photo.width_pixels(), photo.height_pixels());
    let canvas = geometry.canvas_region(source_size, region)?;
    let output_size = fit_within((canvas.width_pixels, canvas.height_pixels), bounds_pixels);
    let turned_renderer = TurnedRenderer {
        photo,
        geometry,
        source_size,
    };
    let Some(straightening) = Straightening::new(
        geometry.straighten_degrees,
        geometry.turned_size(source_size),
    ) else {
        return turned_renderer.render(scaled_previews, canvas, output_size);
    };
    let turned = straightening.turned_region(canvas);
    let turned_bounds = straightening.turned_bounds(canvas, output_size, turned);
    let pixels = turned_renderer.render(scaled_previews, turned, turned_bounds)?;
    Ok(straightening.resample(canvas, output_size, turned, &pixels))
}

/// Renders rectangles of the turned, not yet straightened image.
struct TurnedRenderer<'render> {
    photo: &'render Photo,
    geometry: &'render Geometry,
    source_size: (u32, u32),
}

impl TurnedRenderer<'_> {
    fn render(
        &self,
        scaled_previews: &mut ScaledPreviews,
        turned: Region,
        bounds_pixels: (u32, u32),
    ) -> Result<WorkingImage, String> {
        let source = self.geometry.turned_to_source(turned, self.source_size);
        let source_bounds = self.geometry.source_bounds(bounds_pixels);
        let scaled = scaled_previews.get(self.photo, Some(source), source_bounds)?;
        Ok(self.geometry.orient(scaled))
    }
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::working_image::eight_bit_levels;

    #[test]
    fn a_straightened_render_has_the_size_of_the_unstraightened_one() {
        let photo = Photo::from_pixels(RgbaImage::from_pixel(60, 40, Rgba([50, 60, 70, 255])));
        let mut scaled_previews = ScaledPreviews::default();
        let straightened = Geometry {
            straighten_degrees: 8.0,
            quarter_turns: 1,
            ..Geometry::default()
        };
        let rendered =
            render_region(&photo, &mut scaled_previews, &straightened, None, (20, 20)).unwrap();
        assert_eq!(rendered.dimensions(), (13, 20));
        assert!(
            eight_bit_levels(&rendered)
                .pixels()
                .all(|pixel| pixel.0 == [50, 60, 70, 255])
        );
    }
}
