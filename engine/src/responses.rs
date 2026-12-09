//! The shared output that every thread writes its responses to.

use std::io::{self, Write};
use std::sync::{Arc, Mutex, PoisonError};

use crate::protocol::Response;

/// A handle to the response output that can be cloned and sent across threads.
/// Each response is written as one whole line, never interleaved with another.
#[derive(Clone)]
pub struct ResponseSink {
    output: Arc<Mutex<dyn Write + Send>>,
}

impl ResponseSink {
    /// Wraps `output` so several threads can write responses to it.
    pub fn new(output: impl Write + Send + 'static) -> Self {
        Self {
            output: Arc::new(Mutex::new(output)),
        }
    }

    /// Writes one response as a line of JSON and flushes it.
    ///
    /// # Errors
    ///
    /// Returns an error when the output can no longer be written to.
    pub fn send(&self, response: &Response) -> io::Result<()> {
        let mut output = self.output.lock().unwrap_or_else(PoisonError::into_inner);
        writeln!(output, "{}", response.to_json_line())?;
        output.flush()
    }
}
