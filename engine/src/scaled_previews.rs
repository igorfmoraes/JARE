//! The most recent scaled-down renders of the open image, before any adjustment,
//! kept at the depth the image has and made into working pixels when used.
//!
//! Scaling a large photo down takes far longer than adjusting the result, and
//! while a slider moves, the same sizes are asked for again and again. Two are
//! remembered: the whole image and the zoomed-in region, which the interface
//! asks for in turn.

use image::DynamicImage;

use crate::photo::Photo;
use crate::protocol::Region;
use crate::working_image::WorkingImage;

const REMEMBERED_PREVIEW_COUNT: usize = 2;

/// What a scaled render was made from, to find it again.
#[derive(PartialEq, Eq, Clone, Copy)]
struct PreviewKey {
    region: Option<Region>,
    bounds_pixels: (u32, u32),
}

/// The remembered renders, the most recently used first.
#[derive(Default)]
pub struct ScaledPreviews {
    previews: Vec<(PreviewKey, DynamicImage)>,
}

impl ScaledPreviews {
    /// Returns a copy of `photo` scaled as [`Photo::preview`] would, rendering it
    /// only when it is not remembered.
    ///
    /// # Errors
    ///
    /// Returns a description of the problem when the region is not inside the image.
    pub fn get(
        &mut self,
        photo: &Photo,
        region: Option<Region>,
        (max_width_pixels, max_height_pixels): (u32, u32),
    ) -> Result<WorkingImage, String> {
        let key = PreviewKey {
            region,
            bounds_pixels: (max_width_pixels, max_height_pixels),
        };
        if let Some(position) = self
            .previews
            .iter()
            .position(|(remembered, _)| *remembered == key)
        {
            let entry = self.previews.remove(position);
            self.previews.insert(0, entry);
        } else {
            let preview = photo.preview(region, max_width_pixels, max_height_pixels)?;
            self.previews.insert(0, (key, preview));
            self.previews.truncate(REMEMBERED_PREVIEW_COUNT);
        }
        Ok(self.previews[0].1.to_rgba32f())
    }

    /// Forgets every render, for when another image is opened.
    pub fn clear(&mut self) {
        self.previews.clear();
    }
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;

    #[test]
    fn remembers_the_two_most_recent_sizes() {
        let photo = Photo::from_pixels(RgbaImage::from_pixel(8, 8, Rgba([9, 9, 9, 255])));
        let mut previews = ScaledPreviews::default();
        previews.get(&photo, None, (4, 4)).unwrap();
        previews.get(&photo, None, (2, 2)).unwrap();
        previews.get(&photo, None, (4, 4)).unwrap();
        previews.get(&photo, None, (3, 3)).unwrap();
        let remembered: Vec<_> = previews
            .previews
            .iter()
            .map(|(key, _)| key.bounds_pixels)
            .collect();
        assert_eq!(remembered, vec![(3, 3), (4, 4)]);
    }
}
