//! The conversation with the interface: read requests and hand them out.
//!
//! Pings are answered straight away by the reading thread. Thumbnails and
//! exports each go to a [`WorkerThread`] of their own, and every other command
//! to the one that holds the open image, so a slow command never delays a ping,
//! neither filling a library nor exporting delays the photo being edited, and
//! the responses may come back in a different order than the requests.

use std::io::{self, BufRead, Write};
use std::sync::mpsc::{self, Sender};

use crate::protocol::{Command, Reply, Request, Response};
use crate::responses::ResponseSink;
use crate::worker::WorkerThread;

/// Answers requests read from `requests` by writing responses to `responses`,
/// one line each, until `requests` reaches end of input and every queued
/// command has been answered.
///
/// End of input means the interface closed the pipe, which is the signal to shut
/// down cleanly.
///
/// # Errors
///
/// Returns an error when reading a request or writing a response fails, for
/// example because the interface exited.
pub fn serve(requests: impl BufRead, responses: impl Write + Send + 'static) -> io::Result<()> {
    let responses = ResponseSink::new(responses);
    let (image_requests, image_inbox) = mpsc::channel();
    let (thumbnail_requests, thumbnail_inbox) = mpsc::channel();
    let (export_requests, export_inbox) = mpsc::channel();
    let image_worker = WorkerThread::spawn(image_inbox, responses.clone());
    let thumbnail_worker = WorkerThread::spawn(thumbnail_inbox, responses.clone());
    let export_worker = WorkerThread::spawn(export_inbox, responses.clone());
    let workers = WorkerInboxes {
        images: image_requests,
        thumbnails: thumbnail_requests,
        exports: export_requests,
    };
    let reading = read_requests(requests, &responses, &workers);
    drop(workers);
    let image_work = image_worker.join();
    let thumbnail_work = thumbnail_worker.join();
    let export_work = export_worker.join();
    reading.and(image_work).and(thumbnail_work).and(export_work)
}

/// Where commands are sent to be worked on.
struct WorkerInboxes {
    images: Sender<Request>,
    thumbnails: Sender<Request>,
    exports: Sender<Request>,
}

impl WorkerInboxes {
    fn send(&self, request: Request) -> io::Result<()> {
        let inbox = match request.command {
            Command::RenderThumbnail(_) => &self.thumbnails,
            Command::ExportImage(_) => &self.exports,
            _ => &self.images,
        };
        inbox
            .send(request)
            .map_err(|_| io::Error::other("a worker thread stopped"))
    }
}

fn read_requests(
    requests: impl BufRead,
    responses: &ResponseSink,
    workers: &WorkerInboxes,
) -> io::Result<()> {
    for line in requests.lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        dispatch(Request::parse(&line), responses, workers)?;
    }
    Ok(())
}

fn dispatch(
    parsed: Result<Request, Response>,
    responses: &ResponseSink,
    workers: &WorkerInboxes,
) -> io::Result<()> {
    match parsed {
        Err(failure) => responses.send(&failure),
        Ok(Request {
            id,
            command: Command::Ping,
        }) => responses.send(&Response::success(id, Reply::pong())),
        Ok(request) => workers.send(request),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;

    #[derive(Clone, Default)]
    struct SharedOutput(Arc<Mutex<Vec<u8>>>);

    impl Write for SharedOutput {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().write(bytes)
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    fn serve_text(requests: &str) -> Vec<serde_json::Value> {
        let output = SharedOutput::default();
        serve(requests.as_bytes(), output.clone()).unwrap();
        let text = String::from_utf8(output.0.lock().unwrap().clone()).unwrap();
        text.lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }

    fn response_to(responses: &[serde_json::Value], id: u64) -> &serde_json::Value {
        responses
            .iter()
            .find(|response| response["id"] == id)
            .unwrap()
    }

    #[test]
    fn answers_ping_with_pong() {
        let responses = serve_text("{\"id\": 1, \"command\": \"ping\"}\n");
        assert_eq!(responses.len(), 1);
        assert_eq!(responses[0]["result"]["reply"], "pong");
        assert_eq!(responses[0]["result"]["version"], env!("CARGO_PKG_VERSION"));
    }

    #[test]
    fn answers_every_request_once() {
        let responses = serve_text(concat!(
            "{\"id\": 1, \"command\": \"ping\"}\n",
            "{\"id\": 2, \"command\": \"open_image\", \"path\": \"/nonexistent.png\"}\n",
            "{\"id\": 3, \"command\": \"ping\"}\n",
        ));
        let mut identifiers: Vec<u64> = responses
            .iter()
            .map(|response| response["id"].as_u64().unwrap())
            .collect();
        identifiers.sort_unstable();
        assert_eq!(identifiers, vec![1, 2, 3]);
    }

    #[test]
    fn keeps_serving_after_a_bad_request() {
        let responses = serve_text("garbage\n{\"id\": 2, \"command\": \"ping\"}\n");
        assert_eq!(responses.len(), 2);
        assert!(responses[0]["error"].is_object());
        assert_eq!(response_to(&responses, 2)["result"]["reply"], "pong");
    }

    #[test]
    fn ignores_blank_lines() {
        assert_eq!(serve_text("\n   \n"), Vec::<serde_json::Value>::new());
    }

    #[test]
    fn opening_a_missing_file_fails() {
        let responses = serve_text(
            "{\"id\": 5, \"command\": \"open_image\", \"path\": \"/nonexistent.png\"}\n",
        );
        assert!(
            response_to(&responses, 5)["error"]["message"]
                .as_str()
                .unwrap()
                .contains("/nonexistent.png")
        );
    }

    #[test]
    fn rendering_without_an_image_fails() {
        let responses = serve_text(concat!(
            "{\"id\": 6, \"command\": \"render_preview\", \"max_width_pixels\": 10, ",
            "\"max_height_pixels\": 10, \"output_path\": \"/nonexistent/frame.rgba\"}\n",
        ));
        assert_eq!(
            response_to(&responses, 6)["error"]["message"],
            "No image is open"
        );
    }
}
