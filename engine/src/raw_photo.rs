//! Camera RAW files, developed into an ordinary image as they are opened.
//!
//! The sensor data is demosaiced, white balanced as shot, converted from the
//! camera's colours to sRGB and given the sRGB tone curve, so every edit after
//! that treats it like any other photo.

use std::fmt::Display;
use std::panic::{self, AssertUnwindSafe};
use std::path::Path;

use image::DynamicImage;
use image::metadata::Orientation;
use rawler::decoders::RawDecodeParams;
use rawler::imgop::develop::RawDevelop;
use rawler::rawsource::RawSource;

/// Tells whether the file at `path` comes from a camera this decoder knows,
/// without decoding its pixels.
#[must_use]
pub fn is_camera_raw(path: &Path) -> bool {
    panic::catch_unwind(|| {
        RawSource::new(path).is_ok_and(|source| rawler::get_decoder(&source).is_ok())
    })
    .unwrap_or(false)
}

/// Decodes and develops the RAW file at `path`, turned upright.
///
/// # Errors
///
/// Returns a description of the problem when the file is not a RAW file from
/// a known camera, or its data cannot be decoded.
pub fn open_raw(path: &Path) -> Result<DynamicImage, String> {
    // The decoder panics on some files it does not fully support; that must
    // fail the one file, not stop the engine.
    panic::catch_unwind(AssertUnwindSafe(|| develop(path))).unwrap_or_else(|_| {
        Err(format!(
            "{} is a kind of RAW file that cannot be decoded",
            path.display()
        ))
    })
}

fn develop(path: &Path) -> Result<DynamicImage, String> {
    let source = RawSource::new(path).map_err(describe)?;
    let decoder = rawler::get_decoder(&source).map_err(describe)?;
    let parameters = RawDecodeParams::default();
    let raw = decoder
        .raw_image(&source, &parameters, false)
        .map_err(describe)?;
    let metadata = decoder
        .raw_metadata(&source, &parameters)
        .map_err(describe)?;
    let mut image = RawDevelop::default()
        .develop_intermediate(&raw)
        .map_err(describe)?
        .to_dynamic_image()
        .ok_or("The developed RAW image has no pixels")?;
    let orientation = metadata
        .exif
        .orientation
        .and_then(|value| u8::try_from(value).ok())
        .and_then(Orientation::from_exif);
    if let Some(orientation) = orientation {
        image.apply_orientation(orientation);
    }
    Ok(image)
}

fn describe(problem: impl Display) -> String {
    problem.to_string()
}
