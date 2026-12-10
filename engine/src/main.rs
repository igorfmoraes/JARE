//! `jare-engine`: the image processing half of JARE.
//!
//! The GJS interface starts this program as a child process and talks to it with
//! one JSON message per line: requests on standard input, responses on standard
//! output. Diagnostics go to standard error. See [`protocol`] for the messages
//! and [`session`] for how they are scheduled.

mod adjustments;
mod box_blur;
mod brightness;
mod color_noise_reduction;
mod colorfulness;
mod dehaze;
mod develop;
mod developed_render;
mod effect;
mod export;
mod geometry;
mod grain;
mod guided_filter;
mod local_contrast;
mod noise_reduction;
mod photo;
mod placement;
mod protocol;
mod raw_photo;
mod responses;
mod rows;
mod sampled_curve;
mod scaled_previews;
mod session;
mod sharpening;
mod srgb;
mod straighten;
mod tone_curve;
mod transformed_render;
mod vignette;
mod white_balance;
mod worker;
mod working_image;

use std::io;
use std::process::ExitCode;

fn main() -> ExitCode {
    let requests = io::stdin().lock();
    let responses = io::stdout();
    match session::serve(requests, responses) {
        Ok(()) => ExitCode::SUCCESS,
        Err(io_error) => {
            eprintln!("jare-engine: stopped: {io_error}");
            ExitCode::FAILURE
        }
    }
}
