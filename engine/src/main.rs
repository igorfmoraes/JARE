//! `jare-engine`: the image processing half of JARE.
//!
//! The GJS interface starts this program as a child process and talks to it with
//! one JSON message per line: requests on standard input, responses on standard
//! output. Diagnostics go to standard error. See [`protocol`] for the messages
//! and [`session`] for how they are scheduled.

mod adjustments;
mod colorfulness;
mod develop;
mod geometry;
mod photo;
mod protocol;
mod responses;
mod scaled_previews;
mod session;
mod srgb;
mod straighten;
mod tone_curve;
mod transformed_render;
mod white_balance;
mod worker;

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
