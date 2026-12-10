//! Messages exchanged with the interface.
//!
//! Every message is a single line of JSON. The interface sends a [`Request`] and
//! the engine answers with exactly one [`Response`] carrying the same `id`.
//! Responses may arrive in a different order than their requests.
//!
//! ```json
//! {"id": 1, "command": "ping"}
//! {"id": 1, "result": {"reply": "pong", "version": "0.1.0"}}
//! {"id": 2, "command": "open_image", "path": "/home/me/photo.jpg"}
//! {"id": 2, "result": {"reply": "image_opened", "width_pixels": 6000, "height_pixels": 4000}}
//! {"id": 3, "command": "render_preview", "max_width_pixels": 2560, "max_height_pixels": 1440,
//!  "output_path": "/tmp/jare-previews-1/frame-3.rgba"}
//! {"id": 4, "command": "render_preview", "max_width_pixels": 800, "max_height_pixels": 600,
//!  "output_path": "/tmp/jare-previews-1/frame-4.rgba",
//!  "region": {"x_pixels": 1200, "y_pixels": 900, "width_pixels": 800, "height_pixels": 600},
//!  "adjustments": {"exposure": 0.5, "contrast": 20, "temperature": -15, "vibrance": 30},
//!  "geometry": {"flip_horizontal": true, "quarter_turns": 1, "straighten_degrees": -2.5,
//!               "crop": {"left": 0.1, "top": 0, "width": 0.8, "height": 0.75}}}
//! {"id": 5, "command": "render_thumbnail", "path": "/home/me/other.jpg",
//!  "max_width_pixels": 320, "max_height_pixels": 320, "output_path": "/tmp/jare-previews-1/frame-5.rgba",
//!  "cache_path": "/home/me/.cache/jare/thumbnails/ab12/cd34.jpg", "adjustments": {"exposure": 1}}
//! {"id": 6, "command": "export_image", "path": "/home/me/photo.jpg",
//!  "output_path": "/home/me/Pictures/photo-edited.jpg", "format": "jpeg", "quality_percent": 90,
//!  "max_long_side_pixels": 2048, "adjustments": {"exposure": 0.5}}
//! {"id": 6, "result": {"reply": "image_exported", "width_pixels": 2048, "height_pixels": 1365}}
//! {"id": 3, "result": {"reply": "preview_rendered", "width_pixels": 2160, "height_pixels": 1440,
//!  "stride_bytes": 8640, "image_width_pixels": 4000, "image_height_pixels": 6000}}
//! ```

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::adjustments::Adjustments;
use crate::geometry::Geometry;

/// A command sent by the interface, tagged with an identifier chosen by the sender.
#[derive(Debug, Deserialize, PartialEq)]
pub struct Request {
    /// Copied into the matching [`Response`] so the sender can pair them.
    pub id: u64,
    /// What the engine should do.
    #[serde(flatten)]
    pub command: Command,
}

/// Everything the engine knows how to do.
#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "command", rename_all = "snake_case")]
pub enum Command {
    /// Checks that the engine is alive and responsive. Answered right away, even
    /// while other commands are still running.
    Ping,
    /// Decodes an image file and makes it the one every later command works on.
    OpenImage {
        /// The image file to open.
        path: PathBuf,
    },
    /// Renders the open image with adjustments applied. See [`PreviewRequest`].
    RenderPreview(Box<PreviewRequest>),
    /// Renders a small picture of any image file with adjustments applied,
    /// leaving the open image alone. See [`ThumbnailRequest`].
    RenderThumbnail(Box<ThumbnailRequest>),
    /// Saves any image file with edits applied as a new file, leaving the open
    /// image alone. See [`ExportRequest`].
    ExportImage(Box<ExportRequest>),
}

/// Renders an image file at full size, or at most `max_long_side_pixels` on its
/// longer side, with edits applied, and writes it to `output_path` in `format`.
/// Exports run on a thread of their own, so the slow full-size render never
/// holds up previews or thumbnails.
#[derive(Debug, Deserialize, PartialEq)]
pub struct ExportRequest {
    /// The image file to export.
    pub path: PathBuf,
    /// The file to write, replaced when it exists.
    pub output_path: PathBuf,
    /// The file format to write.
    pub format: ExportFormat,
    /// The JPEG quality, from 1 to 100. Ignored by the lossless formats.
    #[serde(default = "default_quality_percent")]
    pub quality_percent: u8,
    /// The longest the exported image's longer side may be. Full size when absent.
    #[serde(default)]
    pub max_long_side_pixels: Option<u32>,
    /// How to flip, turn and crop the image. Not at all when absent.
    #[serde(default)]
    pub geometry: Geometry,
    /// The edits to apply. None when absent.
    #[serde(default)]
    pub adjustments: Adjustments,
}

/// The file formats an image can be exported in.
#[derive(Debug, Deserialize, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormat {
    /// Lossy, small files, for sharing.
    Jpeg,
    /// Lossless.
    Png,
    /// Lossless, for printing and further editing.
    Tiff,
    /// Lossless WebP; the encoder offers no lossy mode.
    Webp,
}

fn default_quality_percent() -> u8 {
    90
}

/// Renders an image file the way [`PreviewRequest`] renders the open image,
/// for a library of photos. Thumbnails are rendered on a thread of their own,
/// so they never hold up previews of the open image.
#[derive(Debug, Deserialize, PartialEq, Default)]
pub struct ThumbnailRequest {
    /// The image file to render.
    pub path: PathBuf,
    /// Where to also keep the thumbnail as a JPEG file, replaced when it
    /// exists, so the library can show it again without rendering it.
    #[serde(default)]
    pub cache_path: Option<PathBuf>,
    /// How large to render it, where to write it, and the edits to apply.
    #[serde(flatten)]
    pub preview: PreviewRequest,
}

/// Renders the open image, or one region of it, scaled down to fit the given
/// size, and writes it to `output_path` as rows of 8-bit RGBA pixels with no
/// header. A region is never scaled up, so zoomed-in views get real pixels.
#[derive(Debug, Deserialize, PartialEq, Default)]
pub struct PreviewRequest {
    /// The widest the preview may be.
    pub max_width_pixels: u32,
    /// The tallest the preview may be.
    pub max_height_pixels: u32,
    /// Where to write the pixels. The interface owns the file from then on.
    pub output_path: PathBuf,
    /// The part of the full-size final image to render, after flipping,
    /// turning and cropping. The whole image when absent.
    #[serde(default)]
    pub region: Option<Region>,
    /// How to flip, turn and crop the image. Not at all when absent.
    #[serde(default)]
    pub geometry: Geometry,
    /// The edits to apply. None when absent.
    #[serde(default)]
    pub adjustments: Adjustments,
}

/// A rectangle of the full-size, upright image.
#[derive(Debug, Deserialize, PartialEq, Eq, Clone, Copy)]
#[allow(
    clippy::struct_field_names,
    reason = "JARE names carry their unit, and every field here is measured in pixels"
)]
pub struct Region {
    /// The distance from the left edge of the image.
    pub x_pixels: u32,
    /// The distance from the top edge of the image.
    pub y_pixels: u32,
    /// The width of the rectangle.
    pub width_pixels: u32,
    /// The height of the rectangle.
    pub height_pixels: u32,
}

/// The engine's answer to one [`Request`].
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Response {
    /// The identifier of the request being answered, or `None` when the request
    /// was too malformed to read one.
    pub id: Option<u64>,
    /// Whether the request succeeded, and with what.
    #[serde(flatten)]
    pub outcome: Outcome,
}

/// Success or failure of a request.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// The command ran successfully.
    Result(Reply),
    /// The command could not run.
    Error(Failure),
}

/// The data produced by a successful command.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "reply", rename_all = "snake_case")]
pub enum Reply {
    /// Answer to [`Command::Ping`].
    Pong {
        /// The engine version, so the interface can detect a mismatched build.
        version: String,
    },
    /// Answer to [`Command::OpenImage`]: the size of the image, upright.
    ImageOpened {
        /// The width of the full-size image.
        width_pixels: u32,
        /// The height of the full-size image.
        height_pixels: u32,
    },
    /// Answer to [`Command::RenderPreview`]: how to read the pixels written.
    PreviewRendered {
        /// The width of the preview.
        width_pixels: u32,
        /// The height of the preview.
        height_pixels: u32,
        /// The distance from the start of one row to the start of the next.
        stride_bytes: u32,
        /// The width of the full-size final image, after flipping, turning and
        /// cropping, which regions are measured in.
        image_width_pixels: u32,
        /// The height of the full-size final image.
        image_height_pixels: u32,
    },
    /// Answer to [`Command::ExportImage`]: the size of the image written.
    ImageExported {
        /// The width of the exported image.
        width_pixels: u32,
        /// The height of the exported image.
        height_pixels: u32,
    },
}

/// Why a request failed, in words meant for logs rather than for users.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Failure {
    /// A human-readable description of the problem.
    pub message: String,
}

impl Reply {
    /// The answer to [`Command::Ping`].
    #[must_use]
    pub fn pong() -> Self {
        Self::Pong {
            version: env!("CARGO_PKG_VERSION").to_owned(),
        }
    }
}

impl Failure {
    /// Describes why a request failed.
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

impl Request {
    /// Reads a request from one line of JSON.
    ///
    /// # Errors
    ///
    /// Returns a [`Response`] describing the problem when the line is not a
    /// valid request. It carries the request `id` when one could still be read.
    pub fn parse(line: &str) -> Result<Self, Response> {
        serde_json::from_str(line).map_err(|parse_error| Response {
            id: Self::recover_id(line),
            outcome: Outcome::Error(Failure::new(parse_error.to_string())),
        })
    }

    fn recover_id(line: &str) -> Option<u64> {
        let value: serde_json::Value = serde_json::from_str(line).ok()?;
        value.get("id")?.as_u64()
    }
}

impl Response {
    /// Builds a successful response to the request with the given `id`.
    #[must_use]
    pub fn success(id: u64, reply: Reply) -> Self {
        Self {
            id: Some(id),
            outcome: Outcome::Result(reply),
        }
    }

    /// Builds the response to the request with the given `id` from the outcome
    /// of running its command.
    #[must_use]
    pub fn from_result(id: u64, result: Result<Reply, Failure>) -> Self {
        Self {
            id: Some(id),
            outcome: match result {
                Ok(reply) => Outcome::Result(reply),
                Err(failure) => Outcome::Error(failure),
            },
        }
    }

    /// Encodes the response as one line of JSON, without the trailing newline.
    ///
    /// # Panics
    ///
    /// Never in practice: every response type serializes to JSON infallibly.
    #[must_use]
    pub fn to_json_line(&self) -> String {
        serde_json::to_string(self).expect("responses always serialize to JSON")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ping() {
        let request = Request::parse(r#"{"id": 7, "command": "ping"}"#);
        assert_eq!(
            request,
            Ok(Request {
                id: 7,
                command: Command::Ping
            })
        );
    }

    #[test]
    fn unknown_command_keeps_its_id() {
        let failure = Request::parse(r#"{"id": 3, "command": "explode"}"#).unwrap_err();
        assert_eq!(failure.id, Some(3));
        assert!(matches!(failure.outcome, Outcome::Error(_)));
    }

    #[test]
    fn invalid_json_has_no_id() {
        let failure = Request::parse("not json").unwrap_err();
        assert_eq!(failure.id, None);
    }

    #[test]
    fn pong_encodes_as_documented() {
        let response = Response::success(
            1,
            Reply::Pong {
                version: "0.1.0".to_owned(),
            },
        );
        assert_eq!(
            response.to_json_line(),
            r#"{"id":1,"result":{"reply":"pong","version":"0.1.0"}}"#
        );
    }

    #[test]
    fn failure_encodes_as_documented() {
        let response = Request::parse("{}").unwrap_err();
        let encoded: serde_json::Value = serde_json::from_str(&response.to_json_line()).unwrap();
        assert_eq!(encoded["id"], serde_json::Value::Null);
        assert!(encoded["error"]["message"].is_string());
    }

    #[test]
    fn parses_render_preview() {
        let request = Request::parse(
            r#"{"id": 4, "command": "render_preview", "max_width_pixels": 640,
                "max_height_pixels": 480, "output_path": "/tmp/frame.rgba"}"#,
        );
        assert_eq!(
            request,
            Ok(Request {
                id: 4,
                command: Command::RenderPreview(Box::new(PreviewRequest {
                    max_width_pixels: 640,
                    max_height_pixels: 480,
                    output_path: PathBuf::from("/tmp/frame.rgba"),
                    region: None,
                    adjustments: Adjustments::default(),
                    geometry: Geometry::default(),
                }))
            })
        );
    }

    #[test]
    fn reads_known_adjustments_and_ignores_the_others() {
        let request = Request::parse(
            r#"{"id": 5, "command": "render_preview", "max_width_pixels": 1,
                "max_height_pixels": 1, "output_path": "/tmp/frame.rgba",
                "adjustments": {"exposure": -1.5, "shadows": 40, "grain_size": 25}}"#,
        )
        .unwrap();
        let Command::RenderPreview(preview) = request.command else {
            panic!("not a render_preview command");
        };
        assert_eq!(
            preview.adjustments,
            Adjustments {
                exposure: -1.5,
                shadows: 40.0,
                ..Adjustments::default()
            }
        );
    }

    #[test]
    fn preview_rendered_encodes_as_documented() {
        let response = Response::from_result(
            3,
            Ok(Reply::PreviewRendered {
                width_pixels: 2,
                height_pixels: 1,
                stride_bytes: 8,
                image_width_pixels: 20,
                image_height_pixels: 10,
            }),
        );
        assert_eq!(
            response.to_json_line(),
            r#"{"id":3,"result":{"reply":"preview_rendered","width_pixels":2,"height_pixels":1,"stride_bytes":8,"image_width_pixels":20,"image_height_pixels":10}}"#
        );
    }

    #[test]
    fn a_thumbnail_request_names_its_file_beside_the_preview_fields() {
        let request = Request::parse(
            r#"{"id": 5, "command": "render_thumbnail", "path": "/photos/a.jpg", "max_width_pixels": 320, "max_height_pixels": 200, "output_path": "/tmp/t.rgba", "adjustments": {"exposure": 1}}"#,
        );
        let Ok(Request {
            command: Command::RenderThumbnail(thumbnail),
            ..
        }) = request
        else {
            panic!("not a thumbnail request: {request:?}");
        };
        assert_eq!(thumbnail.path, PathBuf::from("/photos/a.jpg"));
        assert_eq!(
            (
                thumbnail.preview.max_width_pixels,
                thumbnail.preview.max_height_pixels
            ),
            (320, 200)
        );
        assert!((thumbnail.preview.adjustments.exposure - 1.0).abs() < f32::EPSILON);
    }
}
