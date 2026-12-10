//! Color noise reduction: smoothing the red, green and blue blotches high ISO
//! photos have, without touching brightness.
//!
//! Each pixel's color is split into its brightness and how far its red and its
//! blue stray from that brightness. Only the two color differences are
//! smoothed, by an edge-keeping filter, so colored details that clearly stand
//! out, like a red sign, keep their color.

use crate::adjustments::{Adjustments, fraction};
use crate::box_blur::Plane;
use crate::effect::Effect;
use crate::guided_filter::{REACH_IN_RADII, smoothed_keeping_edges};
use crate::placement::Placement;
use crate::rows::{Pixel, for_each_pixel_together};
use crate::srgb::{self, LUMINANCE_WEIGHTS};
use crate::working_image::WorkingImage;

/// The color noise level flattened at amount 100 and detail 0.
const LARGEST_NOISE_LEVEL: f32 = 0.12;
/// How much detail 100 lowers the noise level.
const DETAIL_PROTECTION: f32 = 0.8;
/// The smoothed neighborhood at smoothness 0, and how much wider it gets at
/// 100, in pixels of the final image.
const SMALLEST_RADIUS_IMAGE_PIXELS: f64 = 2.0;
const RADIUS_RANGE_IMAGE_PIXELS: f64 = 10.0;
const SMALLEST_VISIBLE_RADIUS_PIXELS: f64 = 0.4;
/// How many times smaller colors are worked on than brightness.
const COLOR_REDUCTION_STEP: u32 = 2;

/// The Color Noise Reduction sliders.
pub struct ColorNoiseReduction {
    noise_level: f32,
    radius_image_pixels: f64,
}

impl ColorNoiseReduction {
    /// The smoothing the sliders ask for, or `None` when the amount is zero.
    #[must_use]
    pub fn new(adjustments: &Adjustments) -> Option<Self> {
        let amount = fraction(adjustments.color_noise_reduction_amount);
        let protection =
            1.0 - DETAIL_PROTECTION * fraction(adjustments.color_noise_reduction_detail);
        let smoothness = f64::from(fraction(adjustments.color_noise_reduction_smoothness));
        (amount > 0.0).then_some(Self {
            noise_level: amount * LARGEST_NOISE_LEVEL * protection,
            radius_image_pixels: SMALLEST_RADIUS_IMAGE_PIXELS
                + smoothness * RADIUS_RANGE_IMAGE_PIXELS,
        })
    }
}

impl ColorNoiseReduction {
    /// How much brighter `channel` is than brightness, at every pixel, smoothed
    /// over `radius_pixels`. Like the eye, it does with colors at half resolution.
    fn smoothed(&self, pixels: &WorkingImage, channel: usize, radius_pixels: f64) -> Plane {
        let differences = Plane::from_pixels(pixels, |pixel| color_difference(pixel, channel));
        let reduced = differences.reduced(COLOR_REDUCTION_STEP as usize);
        let reduced_radius = radius_pixels / f64::from(COLOR_REDUCTION_STEP);
        let size = (differences.width, differences.height);
        smoothed_keeping_edges(&reduced, reduced_radius, self.noise_level)
            .enlarged(COLOR_REDUCTION_STEP as usize, size)
    }
}

impl Effect for ColorNoiseReduction {
    fn apply(&self, pixels: &mut WorkingImage, placement: &Placement) {
        let radius = placement.in_output_pixels(self.radius_image_pixels);
        if radius < SMALLEST_VISIBLE_RADIUS_PIXELS {
            return;
        }
        let red_differences = self.smoothed(pixels, 0, radius);
        let blue_differences = self.smoothed(pixels, 2, radius);
        let width = pixels.width() as usize;
        for_each_pixel_together(pixels, |column, row, pixel| {
            let index = row as usize * width + column as usize;
            recolor(
                pixel,
                red_differences.values[index],
                blue_differences.values[index],
            );
        });
    }

    fn reach_image_pixels(&self, _image_long_side_pixels: f64) -> f64 {
        self.radius_image_pixels * REACH_IN_RADII
    }
}

fn color_channels([red, green, blue, _]: Pixel) -> [f32; 3] {
    [red, green, blue]
}

/// How much brighter one channel of a pixel is than the pixel's brightness.
fn color_difference(pixel: Pixel, channel: usize) -> f32 {
    let channels = color_channels(pixel);
    channels[channel] - srgb::luminance(channels)
}

/// Gives `pixel` new red and blue differences, keeping its brightness: green
/// takes whatever value keeps it.
fn recolor(pixel: &mut Pixel, red_difference: f32, blue_difference: f32) {
    let brightness = srgb::luminance(color_channels(*pixel));
    let red = brightness + red_difference;
    let blue = brightness + blue_difference;
    let [red_weight, green_weight, blue_weight] = LUMINANCE_WEIGHTS;
    let green = (brightness - red_weight * red - blue_weight * blue) / green_weight;
    pixel[0] = red;
    pixel[1] = green;
    pixel[2] = blue;
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};

    use super::*;
    use crate::effect::AppliesToLevels;
    use crate::protocol::Region;

    fn placement() -> Placement {
        Placement {
            region: Region {
                x_pixels: 0,
                y_pixels: 0,
                width_pixels: 60,
                height_pixels: 60,
            },
            image_size_pixels: (60, 60),
            output_size_pixels: (60, 60),
        }
    }

    /// Grey made of a checker of faintly red and faintly green specks, and a
    /// strongly red square.
    fn blotchy() -> RgbaImage {
        RgbaImage::from_fn(60, 60, |column, row| {
            let inside = (20..40).contains(&column) && (20..40).contains(&row);
            let speck = [[134, 120, 124], [114, 128, 124]][usize::from((column + row) % 2 == 0)];
            let [red, green, blue] = [speck, [200, 40, 40]][usize::from(inside)];
            Rgba([red, green, blue, 255])
        })
    }

    #[test]
    fn specks_lose_their_color_and_strong_colors_stay() {
        let mut pixels = blotchy();
        let adjustments = Adjustments {
            color_noise_reduction_amount: 100.0,
            ..Adjustments::default()
        };
        ColorNoiseReduction::new(&adjustments)
            .unwrap()
            .apply_to_levels(&mut pixels, &placement());
        let [red, _, blue, _] = pixels.get_pixel(4, 4).0;
        let colorfulness_before = 124 - 114;
        assert!(
            red.abs_diff(blue) * 2 < colorfulness_before,
            "speck: {:?}",
            pixels.get_pixel(4, 4)
        );
        let [red, green, _, _] = pixels.get_pixel(30, 30).0;
        assert!(
            red > 180 && green < 60,
            "square: {:?}",
            pixels.get_pixel(30, 30)
        );
    }

    #[test]
    fn brightness_is_kept() {
        let mut pixel = [0.8, 0.4, 0.2, 1.0];
        let before = srgb::luminance(color_channels(pixel));
        recolor(&mut pixel, 0.0, 0.0);
        assert!((srgb::luminance(color_channels(pixel)) - before).abs() < 1e-6);
    }
}
