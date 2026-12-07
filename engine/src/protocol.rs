//! Messages exchanged with the interface.
//!
//! Every message is a single line of JSON. The interface sends a [`Request`] and
//! the engine answers with exactly one [`Response`] carrying the same `id`.
//!
//! ```json
//! {"id": 1, "command": "ping"}
//! {"id": 1, "result": {"reply": "pong", "version": "0.1.0"}}
//! ```

use serde::{Deserialize, Serialize};

/// A command sent by the interface, tagged with an identifier chosen by the sender.
#[derive(Debug, Deserialize, PartialEq, Eq)]
pub struct Request {
    /// Copied into the matching [`Response`] so the sender can pair them.
    pub id: u64,
    /// What the engine should do.
    #[serde(flatten)]
    pub command: Command,
}

/// Everything the engine knows how to do.
#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(tag = "command", rename_all = "snake_case")]
pub enum Command {
    /// Checks that the engine is alive and responsive.
    Ping,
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
}

/// Why a request failed, in words meant for logs rather than for users.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Failure {
    /// A human-readable description of the problem.
    pub message: String,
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
            outcome: Outcome::Error(Failure {
                message: parse_error.to_string(),
            }),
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
}
