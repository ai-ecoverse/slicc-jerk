use crate::browser::CdpOpener;
use crate::browser_select::Lookup;
use crate::cli::{usage, Ctx, Io};
use crate::config::{parse_duration, Entry, LoginMode};
use crate::dispatch;
use crate::exit::Exit;
use crate::oauth::{intercept, CdpOpener as _, CdpResult};
use crate::run::{authorize_line, kernel_process::PipedLogin, Outcome};
use std::time::{Duration, Instant};

pub fn create(entry: &Entry, args: &[String], ctx: &Ctx<'_>, io: &mut Io<'_>) -> Exit {
    let login = entry.provider.kernel_login.as_ref().unwrap();
    let cli = entry.provider.requires.as_deref().unwrap();
    let flags = match dispatch::parse_flags(
        args,
        &["--name", "--scope", "--expires", "--cdp", "--seven-origin"],
        &["--force"],
        0,
    ) {
        Ok(flags) => flags,
        Err(e) => return usage(&format!("{} create: {e}", entry.id), io),
    };
    let vars = match dispatch::vars(entry, &flags) {
        Ok(vars) => vars,
        Err(e) => return usage(&e, io),
    };
    let required = login.requires_cli.as_deref().unwrap_or(cli);
    let Some(path) = crate::which::find(cli, ctx.env, ctx.exists) else {
        let _ = writeln!(io.err, "jerk: {cli} is not on PATH; install {required}");
        return Exit::Unavailable;
    };
    let mut argv = vec![path.to_string_lossy().into_owned()];
    argv.extend(crate::template::render_args(&login.args, &vars));
    let url_timeout = login
        .url_timeout
        .as_deref()
        .and_then(parse_duration)
        .unwrap_or(Duration::from_secs(30));
    let timeout = login
        .timeout
        .as_deref()
        .and_then(parse_duration)
        .unwrap_or(Duration::from_secs(120));
    let deadline = Instant::now() + url_timeout;
    let mut remove_env = entry.provider.env.clone();
    remove_env.extend_from_slice(&login.remove_env);
    let Some(mut child) = PipedLogin::start(
        &argv,
        &remove_env,
        login.mode == LoginMode::Redirect,
        deadline,
    ) else {
        let _ = writeln!(io.err, "jerk: cannot start {cli} in the kernel");
        return Exit::Unavailable;
    };
    let url = match authorize_line(&mut child, &login.authorize_prefix, io.out) {
        Ok(Some(url)) => url,
        missing => {
            let _ = writeln!(
                io.err,
                "jerk: {cli} did not print its authorization URL; this login requires {required}"
            );
            return if matches!(missing, Ok(None)) {
                finish(child.finish("", url_timeout), cli, true, io)
            } else {
                Exit::Error
            };
        }
    };
    let opener = CdpOpener {
        flag: flags.value("--cdp"),
        seven_origin: flags.value("--seven-origin"),
        lookup: Lookup::new(ctx.env, ctx.runner, ctx.exists),
    };
    let CdpResult(mut cdp) = match opener.open(io.err) {
        Ok(cdp) => cdp,
        Err(e) => {
            let _ = writeln!(io.err, "jerk: {e}");
            return e.exit;
        }
    };
    let result = match &login.redirect_uri {
        Some(uri) => {
            intercept::capture_redirect(&mut cdp, &url, uri, timeout, io.err).map(|mut redirect| {
                redirect.push('\n');
                child.finish(&redirect, timeout)
            })
        }
        None => intercept::with_sign_in_tab(&mut cdp, &url, None, |_, _| {
            let _ = writeln!(io.err, "jerk: sign-in opened in browser");
            Ok(child.wait(io.out, timeout))
        }),
    };
    match result {
        Ok(outcome) => finish(outcome, cli, false, io),
        Err(e) => {
            let _ = writeln!(
                io.err,
                "jerk: could not complete the {cli} browser sign-in: {}",
                e.message
            );
            e.exit
        }
    }
}

fn finish(outcome: Outcome, cli: &str, missing_url: bool, io: &mut Io<'_>) -> Exit {
    match outcome {
        Outcome::Exited { code, stdout, .. } => {
            let _ = io.out.write_all(stdout.as_bytes());
            match code {
                0 if missing_url => Exit::Error,
                0 => Exit::Ok,
                code => Exit::Child(code),
            }
        }
        Outcome::TimedOut => {
            let _ = writeln!(io.err, "jerk: {cli} login timed out");
            Exit::Error
        }
        _ => {
            let _ = writeln!(io.err, "jerk: {cli} login I/O failed");
            Exit::Error
        }
    }
}
