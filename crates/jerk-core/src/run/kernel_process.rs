use super::{Opts, Outcome, Process, Runner};
use serde_json::json;
use std::io::{self, Read};
use std::path::Path;
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

#[link(wasm_import_module = "jerk_process")]
extern "C" {
    fn run(ptr: *const u8, len: usize) -> usize;
    fn take(ptr: *mut u8, len: usize) -> u32;
    fn start(ptr: *const u8, len: usize) -> u32;
    fn read(ptr: *mut u8, len: usize, timeout_ms: u32) -> i32;
    fn finish(ptr: *const u8, len: usize, timeout_ms: u32) -> usize;
    fn abort();
}

pub(crate) struct PipedLogin {
    deadline: Instant,
}

impl PipedLogin {
    pub fn start(
        argv: &[String],
        remove_env: &[String],
        pipe_input: bool,
        deadline: Instant,
    ) -> Option<Self> {
        let request =
            json!({ "argv": argv, "remove_env": remove_env, "pipe_input": pipe_input }).to_string();
        (unsafe { start(request.as_ptr(), request.len()) } == 0).then(|| Self { deadline })
    }

    pub fn finish(self, input: &str, timeout: Duration) -> Outcome {
        response(unsafe { finish(input.as_ptr(), input.len(), timeout.as_millis() as u32) })
    }

    pub fn wait(mut self, out: &mut dyn io::Write, timeout: Duration) -> Outcome {
        self.deadline = Instant::now() + timeout;
        if let Err(e) = io::copy(&mut self, out) {
            return if e.kind() == io::ErrorKind::TimedOut {
                Outcome::TimedOut
            } else {
                Outcome::Failed(e.to_string())
            };
        }
        let remaining = self.deadline.saturating_duration_since(Instant::now());
        self.finish("", remaining)
    }
}

impl Read for PipedLogin {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let remaining = self.deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        match unsafe { read(buf.as_mut_ptr(), buf.len(), remaining.as_millis() as u32) } {
            -2 => Err(io::ErrorKind::TimedOut.into()),
            n if (0..=buf.len() as i32).contains(&n) => Ok(n as usize),
            _ => Err(io::Error::other("cannot read provider stdout")),
        }
    }
}

impl Drop for PipedLogin {
    fn drop(&mut self) {
        unsafe { abort() };
    }
}

impl Runner for Process {
    fn run(&self, program: &Path, args: &[String], opts: &Opts<'_>) -> Outcome {
        let argv: Vec<String> = std::iter::once(program.to_string_lossy().into_owned())
            .chain(args.iter().cloned())
            .collect();
        let request = Zeroizing::new(
            json!({
                "argv": argv,
                "remove_env": opts.remove_env,
                "input": opts.input,
                "interactive": opts.interactive,
                "timeout_ms": opts.timeout.map(|t| t.as_millis() as u64),
            })
            .to_string(),
        );
        response(unsafe { run(request.as_ptr(), request.len()) })
    }
}

fn response(len: usize) -> Outcome {
    if len > 16 * 1024 * 1024 + 4096 {
        return Outcome::Failed("invalid kernel process response".into());
    }
    let mut bytes = Zeroizing::new(vec![0; len]);
    if unsafe { take(bytes.as_mut_ptr(), len) } != 0 {
        return Outcome::Failed("kernel process imports are unavailable".into());
    }
    let Ok(reply) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Outcome::Failed("invalid kernel process response".into());
    };
    if reply["timeout"] == true {
        return Outcome::TimedOut;
    }
    if let Some(code) = reply["code"].as_i64() {
        return Outcome::Exited {
            code: code as i32,
            stdout: reply["stdout"].as_str().unwrap_or_default().to_string(),
            stderr: reply["stderr"].as_str().unwrap_or_default().to_string(),
        };
    }
    Outcome::Failed("cannot run provider in the kernel".into())
}
