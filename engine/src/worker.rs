//! The background thread that runs image commands, one at a time, in the order
//! they were received, so that reading requests and answering pings never wait
//! for image work.

use std::fs;
use std::io;
use std::path::Path;
use std::sync::mpsc::Receiver;
use std::thread::{self, JoinHandle};

use image::RgbaImage;

use crate::develop::develop;
use crate::photo::Photo;
use crate::protocol::{Command, Failure, PreviewRequest, Reply, Request, Response};
use crate::responses::ResponseSink;
use crate::scaled_previews::ScaledPreviews;
use crate::transformed_render::render_region;

/// The running background thread.
pub struct WorkerThread {
    thread: JoinHandle<io::Result<()>>,
}

impl WorkerThread {
    /// Starts a thread that runs every request received from `requests` and
    /// sends each response to `responses`. It stops once `requests` is closed
    /// and every queued request has been answered.
    #[must_use]
    pub fn spawn(requests: Receiver<Request>, responses: ResponseSink) -> Self {
        let thread = thread::spawn(move || Worker::default().serve(&requests, &responses));
        Self { thread }
    }

    /// Waits for the thread to finish its queued requests.
    ///
    /// # Errors
    ///
    /// Returns an error when a response could not be written or the thread panicked.
    pub fn join(self) -> io::Result<()> {
        self.thread
            .join()
            .unwrap_or_else(|_| Err(io::Error::other("the worker thread panicked")))
    }
}

#[derive(Default)]
struct Worker {
    photo: Option<Photo>,
    scaled_previews: ScaledPreviews,
}

impl Worker {
    fn serve(&mut self, requests: &Receiver<Request>, responses: &ResponseSink) -> io::Result<()> {
        for request in requests {
            responses.send(&self.handle(request))?;
        }
        Ok(())
    }

    fn handle(&mut self, request: Request) -> Response {
        let result = match request.command {
            Command::Ping => Ok(Reply::pong()),
            Command::OpenImage { path } => self.open_image(&path),
            Command::RenderPreview(preview_request) => self.render_preview(&preview_request),
        };
        Response::from_result(request.id, result)
    }

    fn open_image(&mut self, path: &Path) -> Result<Reply, Failure> {
        let photo = Photo::open(path).map_err(|open_error| {
            Failure::new(format!("Could not open {}: {open_error}", path.display()))
        })?;
        let reply = Reply::ImageOpened {
            width_pixels: photo.width_pixels(),
            height_pixels: photo.height_pixels(),
        };
        self.photo = Some(photo);
        self.scaled_previews.clear();
        Ok(reply)
    }

    fn render_preview(&mut self, request: &PreviewRequest) -> Result<Reply, Failure> {
        let photo = self
            .photo
            .as_ref()
            .ok_or_else(|| Failure::new("No image is open"))?;
        if request.max_width_pixels == 0 || request.max_height_pixels == 0 {
            return Err(Failure::new(
                "The preview must be at least one pixel wide and tall",
            ));
        }
        let geometry = &request.geometry;
        let source_size = (photo.width_pixels(), photo.height_pixels());
        let bounds_pixels = (request.max_width_pixels, request.max_height_pixels);
        let mut preview = render_region(
            photo,
            &mut self.scaled_previews,
            geometry,
            request.region,
            bounds_pixels,
        )
        .map_err(Failure::new)?;
        develop(&request.adjustments, &mut preview);
        write_frame(&request.output_path, &preview)?;
        let (image_width_pixels, image_height_pixels) = geometry.output_size(source_size);
        Ok(Reply::PreviewRendered {
            width_pixels: preview.width(),
            height_pixels: preview.height(),
            stride_bytes: preview.width() * 4,
            image_width_pixels,
            image_height_pixels,
        })
    }
}

fn write_frame(output_path: &Path, preview: &RgbaImage) -> Result<(), Failure> {
    fs::write(output_path, preview.as_raw()).map_err(|write_error| {
        Failure::new(format!(
            "Could not write {}: {write_error}",
            output_path.display()
        ))
    })
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use image::Rgba;

    use super::*;

    fn scratch_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("jare-engine-test-{}-{name}", std::process::id()))
    }

    fn request(command: Command) -> Request {
        Request { id: 1, command }
    }

    fn reply(response: Response) -> Reply {
        match response.outcome {
            crate::protocol::Outcome::Result(reply) => reply,
            crate::protocol::Outcome::Error(failure) => panic!("{}", failure.message),
        }
    }

    #[test]
    fn opens_an_image_and_renders_a_scaled_preview() {
        let image_path = scratch_path("blue.png");
        let frame_path = scratch_path("frame.rgba");
        RgbaImage::from_pixel(8, 6, Rgba([0, 0, 255, 255]))
            .save(&image_path)
            .unwrap();
        let mut worker = Worker::default();

        let opened = reply(worker.handle(request(Command::OpenImage {
            path: image_path.clone(),
        })));
        let rendered = reply(
            worker.handle(request(Command::RenderPreview(PreviewRequest {
                max_width_pixels: 4,
                max_height_pixels: 4,
                output_path: frame_path.clone(),
                ..PreviewRequest::default()
            }))),
        );
        let frame = fs::read(&frame_path).unwrap();
        fs::remove_file(image_path).unwrap();
        fs::remove_file(frame_path).unwrap();

        assert_eq!(
            opened,
            Reply::ImageOpened {
                width_pixels: 8,
                height_pixels: 6
            }
        );
        assert_eq!(
            rendered,
            Reply::PreviewRendered {
                width_pixels: 4,
                height_pixels: 3,
                stride_bytes: 16,
                image_width_pixels: 8,
                image_height_pixels: 6
            }
        );
        assert_eq!(frame.len(), 4 * 3 * 4);
        assert_eq!(&frame[..4], &[0, 0, 255, 255]);
    }
}
