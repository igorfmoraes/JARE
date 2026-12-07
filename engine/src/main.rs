//! `jare-engine`: the image processing half of JARE.
//!
//! The GJS interface starts this program as a child process and talks to it with
//! one JSON message per line: requests on standard input, responses on standard
//! output. Diagnostics go to standard error. See [`protocol`] for the messages.

mod protocol;
mod session;

use std::io;
use std::process::ExitCode;

fn main() -> ExitCode {
    let requests = io::stdin().lock();
    let responses = io::stdout().lock();
    match session::serve(requests, responses) {
        Ok(()) => ExitCode::SUCCESS,
        Err(io_error) => {
            eprintln!("jare-engine: stopped: {io_error}");
            ExitCode::FAILURE
        }
    }
}
