//! The conversation with the interface: read a request, answer it, repeat.

use std::io::{self, BufRead, Write};

use crate::protocol::{Command, Reply, Request, Response};

/// Answers requests read from `requests` by writing responses to `responses`,
/// one line each, until `requests` reaches end of input.
///
/// End of input means the interface closed the pipe, which is the signal to shut
/// down cleanly.
///
/// # Errors
///
/// Returns an error when reading a request or writing a response fails, for
/// example because the interface exited.
pub fn serve(requests: impl BufRead, mut responses: impl Write) -> io::Result<()> {
    for line in requests.lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let response = answer(&line);
        writeln!(responses, "{}", response.to_json_line())?;
        responses.flush()?;
    }
    Ok(())
}

fn answer(line: &str) -> Response {
    match Request::parse(line) {
        Ok(request) => Response::success(request.id, run(&request.command)),
        Err(failure) => failure,
    }
}

fn run(command: &Command) -> Reply {
    match command {
        Command::Ping => Reply::Pong {
            version: env!("CARGO_PKG_VERSION").to_owned(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn serve_text(requests: &str) -> String {
        let mut responses = Vec::new();
        serve(requests.as_bytes(), &mut responses).unwrap();
        String::from_utf8(responses).unwrap()
    }

    #[test]
    fn answers_ping_with_pong() {
        let responses = serve_text("{\"id\": 1, \"command\": \"ping\"}\n");
        let expected = format!(
            "{{\"id\":1,\"result\":{{\"reply\":\"pong\",\"version\":\"{}\"}}}}\n",
            env!("CARGO_PKG_VERSION")
        );
        assert_eq!(responses, expected);
    }

    #[test]
    fn answers_every_request_in_order() {
        let responses =
            serve_text("{\"id\": 1, \"command\": \"ping\"}\n{\"id\": 2, \"command\": \"ping\"}\n");
        let identifiers: Vec<u64> = responses
            .lines()
            .map(|line| {
                serde_json::from_str::<serde_json::Value>(line).unwrap()["id"]
                    .as_u64()
                    .unwrap()
            })
            .collect();
        assert_eq!(identifiers, vec![1, 2]);
    }

    #[test]
    fn keeps_serving_after_a_bad_request() {
        let responses = serve_text("garbage\n{\"id\": 2, \"command\": \"ping\"}\n");
        let lines: Vec<&str> = responses.lines().collect();
        assert_eq!(lines.len(), 2);
        assert!(lines[0].contains("\"error\""));
        assert!(lines[1].contains("\"pong\""));
    }

    #[test]
    fn ignores_blank_lines() {
        assert_eq!(serve_text("\n   \n"), "");
    }
}
