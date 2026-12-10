//! The background thread that runs image commands, one at a time, in the order
//! they were received, so that reading requests and answering pings never wait
//! for image work.

use std::fs;
use std::io;
use std::path::Path;
use std::sync::mpsc::Receiver;
use std::thread::{self, JoinHandle};

use image::RgbaImage;

use crate::developed_render::render_developed;
use crate::export::encode;
use crate::photo::Photo;
use crate::protocol::{
    Command, ExportFormat, ExportRequest, Failure, PreviewRequest, Reply, Request, Response,
    ThumbnailRequest,
};
use crate::responses::ResponseSink;
use crate::scaled_previews::ScaledPreviews;
use crate::working_image::{WorkingImage, eight_bit_levels};

/// Cached thumbnails are small and only shown in the library grid, so they can
/// be compressed hard.
const CACHED_THUMBNAIL_QUALITY_PERCENT: u8 = 85;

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
            Command::RenderThumbnail(thumbnail_request) => render_thumbnail(&thumbnail_request),
            Command::ExportImage(export_request) => export_image(&export_request),
        };
        Response::from_result(request.id, result)
    }

    fn open_image(&mut self, path: &Path) -> Result<Reply, Failure> {
        let photo = open_photo(path)?;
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
        render_and_write(photo, &mut self.scaled_previews, request).map(|(reply, _)| reply)
    }
}

/// Decodes an image file without touching the open image, and keeps a copy of
/// the thumbnail as a JPEG when asked to.
fn render_thumbnail(request: &ThumbnailRequest) -> Result<Reply, Failure> {
    let photo = open_photo(&request.path)?;
    let (reply, thumbnail) =
        render_and_write(&photo, &mut ScaledPreviews::default(), &request.preview)?;
    if let Some(cache_path) = &request.cache_path {
        write_cached_thumbnail(cache_path, &thumbnail)?;
    }
    Ok(reply)
}

/// Writes next to `cache_path` first and then moves the file into place, so
/// the interface never reads a half-written thumbnail.
fn write_cached_thumbnail(cache_path: &Path, thumbnail: &WorkingImage) -> Result<(), Failure> {
    let encoded = encode(
        thumbnail,
        ExportFormat::Jpeg,
        CACHED_THUMBNAIL_QUALITY_PERCENT,
    )
    .map_err(|encode_error| {
        Failure::new(format!("Could not encode the thumbnail: {encode_error}"))
    })?;
    let partial_path = cache_path.with_extension("partial");
    fs::write(&partial_path, encoded)
        .and_then(|()| fs::rename(&partial_path, cache_path))
        .map_err(|write_error| {
            Failure::new(format!(
                "Could not write {}: {write_error}",
                cache_path.display()
            ))
        })
}

/// Renders an image file at full size, or smaller, and writes it in the format asked for.
fn export_image(request: &ExportRequest) -> Result<Reply, Failure> {
    let photo = open_photo(&request.path)?;
    let longest_pixels = request.max_long_side_pixels.unwrap_or(u32::MAX).max(1);
    let render_request = PreviewRequest {
        max_width_pixels: longest_pixels,
        max_height_pixels: longest_pixels,
        geometry: request.geometry,
        adjustments: request.adjustments,
        ..PreviewRequest::default()
    };
    let pixels = render_developed(&photo, &mut ScaledPreviews::default(), &render_request)
        .map_err(Failure::new)?;
    let encoded =
        encode(&pixels, request.format, request.quality_percent).map_err(|encode_error| {
            Failure::new(format!("Could not encode the image: {encode_error}"))
        })?;
    fs::write(&request.output_path, encoded).map_err(|write_error| {
        Failure::new(format!(
            "Could not write {}: {write_error}",
            request.output_path.display()
        ))
    })?;
    Ok(Reply::ImageExported {
        width_pixels: pixels.width(),
        height_pixels: pixels.height(),
    })
}

fn open_photo(path: &Path) -> Result<Photo, Failure> {
    Photo::open(path).map_err(|open_error| {
        Failure::new(format!("Could not open {}: {open_error}", path.display()))
    })
}

/// Renders `photo` as `request` asks, writes the pixels, and describes them.
/// The pixels are returned too, for anything else to be done with them.
fn render_and_write(
    photo: &Photo,
    scaled_previews: &mut ScaledPreviews,
    request: &PreviewRequest,
) -> Result<(Reply, WorkingImage), Failure> {
    if request.max_width_pixels == 0 || request.max_height_pixels == 0 {
        return Err(Failure::new(
            "The preview must be at least one pixel wide and tall",
        ));
    }
    let preview = render_developed(photo, scaled_previews, request).map_err(Failure::new)?;
    write_frame(&request.output_path, &eight_bit_levels(&preview))?;
    let source_size = (photo.width_pixels(), photo.height_pixels());
    let (image_width_pixels, image_height_pixels) = request.geometry.output_size(source_size);
    let reply = Reply::PreviewRendered {
        width_pixels: preview.width(),
        height_pixels: preview.height(),
        stride_bytes: preview.width() * 4,
        image_width_pixels,
        image_height_pixels,
    };
    Ok((reply, preview))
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
        let rendered = reply(worker.handle(request(Command::RenderPreview(Box::new(
            PreviewRequest {
                max_width_pixels: 4,
                max_height_pixels: 4,
                output_path: frame_path.clone(),
                ..PreviewRequest::default()
            },
        )))));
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

    #[test]
    fn an_export_writes_the_edited_image_turned_and_scaled_to_its_long_side() {
        let image_path = scratch_path("export-source.png");
        let output_path = scratch_path("exported.png");
        RgbaImage::from_pixel(40, 20, Rgba([100, 100, 100, 255]))
            .save(&image_path)
            .unwrap();
        let export = ExportRequest {
            path: image_path.clone(),
            output_path: output_path.clone(),
            format: crate::protocol::ExportFormat::Png,
            quality_percent: 90,
            max_long_side_pixels: Some(10),
            geometry: crate::geometry::Geometry {
                quarter_turns: 1,
                ..crate::geometry::Geometry::default()
            },
            adjustments: crate::adjustments::Adjustments {
                exposure: 1.0,
                ..crate::adjustments::Adjustments::default()
            },
        };

        let exported =
            reply(Worker::default().handle(request(Command::ExportImage(Box::new(export)))));
        let written = image::open(&output_path).unwrap().into_rgb8();
        fs::remove_file(image_path).unwrap();
        fs::remove_file(output_path).unwrap();

        assert_eq!(
            exported,
            Reply::ImageExported {
                width_pixels: 5,
                height_pixels: 10
            }
        );
        assert_eq!(written.dimensions(), (5, 10));
        assert!(
            written.get_pixel(2, 5)[0] > 120,
            "{:?}",
            written.get_pixel(2, 5)
        );
    }

    #[test]
    fn a_thumbnail_renders_its_file_with_edits_and_leaves_the_open_image_alone() {
        let image_path = scratch_path("grey.png");
        let frame_path = scratch_path("thumbnail.rgba");
        RgbaImage::from_pixel(10, 4, Rgba([100, 100, 100, 255]))
            .save(&image_path)
            .unwrap();
        let mut worker = Worker::default();
        let thumbnail = ThumbnailRequest {
            path: image_path.clone(),
            cache_path: None,
            preview: PreviewRequest {
                max_width_pixels: 5,
                max_height_pixels: 5,
                output_path: frame_path.clone(),
                adjustments: crate::adjustments::Adjustments {
                    exposure: 1.0,
                    ..crate::adjustments::Adjustments::default()
                },
                ..PreviewRequest::default()
            },
        };

        let rendered = reply(worker.handle(request(Command::RenderThumbnail(Box::new(thumbnail)))));
        let frame = fs::read(&frame_path).unwrap();
        let preview = worker.handle(request(Command::RenderPreview(Box::default())));
        fs::remove_file(image_path).unwrap();
        fs::remove_file(frame_path).unwrap();

        assert!(matches!(
            rendered,
            Reply::PreviewRendered {
                width_pixels: 5,
                height_pixels: 2,
                ..
            }
        ));
        assert!(frame[0] > 100, "the exposure was not applied: {}", frame[0]);
        assert!(
            matches!(preview.outcome, crate::protocol::Outcome::Error(_)),
            "no image should be open"
        );
    }

    #[test]
    fn a_thumbnail_can_be_kept_as_a_jpeg_file_too() {
        let image_path = scratch_path("cached-source.png");
        let frame_path = scratch_path("cached-thumbnail.rgba");
        let cache_path = scratch_path("cached-thumbnail.jpg");
        RgbaImage::from_pixel(10, 4, Rgba([100, 150, 200, 255]))
            .save(&image_path)
            .unwrap();
        let thumbnail = ThumbnailRequest {
            path: image_path.clone(),
            cache_path: Some(cache_path.clone()),
            preview: PreviewRequest {
                max_width_pixels: 5,
                max_height_pixels: 5,
                output_path: frame_path.clone(),
                ..PreviewRequest::default()
            },
        };

        reply(Worker::default().handle(request(Command::RenderThumbnail(Box::new(thumbnail)))));
        let cached = image::open(&cache_path).unwrap().into_rgb8();
        for path in [image_path, frame_path, cache_path] {
            fs::remove_file(path).unwrap();
        }

        assert_eq!(cached.dimensions(), (5, 2));
        let pixel = cached.get_pixel(2, 1);
        assert!(
            pixel[0].abs_diff(100) <= 4 && pixel[2].abs_diff(200) <= 4,
            "the cached copy differs: {pixel:?}"
        );
    }
}
