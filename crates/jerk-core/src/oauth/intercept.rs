use crate::exit::Exit;
use crate::oauth::sign_in_page::SignInPage;
use crate::oauth::{self, OAuthError, Token};
use cdp_client::cdp::Cdp;
use cdp_client::fetch::{self, Decision, Fulfill, Interception, Overrides, Pattern};
use jerk_oauth::capture;
use jerk_oauth::config::{CaptureAt, CaptureFrom, Flow, OAuthConfig};
use jerk_oauth::pkce;
use jerk_oauth::relay;
use jerk_oauth::rewrite;
use jerk_oauth::template;
use serde_json::json;
use std::collections::BTreeMap;
use std::io::Write;
use std::time::{Duration, Instant};

const CLEANUP: Duration = Duration::from_secs(5);

struct Captured {
    value: String,
    fields: BTreeMap<String, String>,
}

#[allow(clippy::too_many_arguments)]
pub fn run(
    cdp: &mut Cdp,
    config: &OAuthConfig,
    scope: Option<&str>,
    now_secs: u64,
    random_32: &[u8; 32],
    random_16: &[u8; 16],
    http_post: &oauth::HttpPost<'_>,
    err: &mut dyn Write,
    cors_origins: &[String],
) -> Result<Token, OAuthError> {
    let timeout_ms = jerk_oauth::config::timeout_ms(config);

    let (verifier, challenge) = if config.flow == Flow::Pkce {
        let v = pkce::verifier(random_32);
        let c = pkce::challenge(&v);
        (Some(v), Some(c))
    } else {
        (None, None)
    };

    let state = if let Some(r) = &config.relay {
        relay::build_state(r, random_16)
    } else {
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine;
        URL_SAFE_NO_PAD.encode(random_16)
    };

    let nonce = {
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine;
        URL_SAFE_NO_PAD.encode(&random_16[..8])
    };

    let actual_scope = scope.or(config.scope.as_deref()).unwrap_or("");

    let mut vars: Vec<(&str, &str)> = vec![
        ("client_id", &config.client_id),
        ("redirect_uri", &config.redirect_uri),
        ("scope", actual_scope),
        ("state", &state),
        ("nonce", &nonce),
    ];
    if let Some(c) = &challenge {
        vars.push(("code_challenge", c));
    }
    let authorize_url = template::render(&config.authorize_url, &vars);
    let mut config = config.clone();
    if let Some(url) = config.capture.url.clone() {
        let secret = config.client_secret.clone();
        config.capture.url = Some(rendered_capture_url(&url, &vars, secret.as_deref())?);
    }

    let browser_context = if config.isolate == Some(true) {
        let result = cdp
            .call("Target.createBrowserContext", json!({}), None)
            .map_err(map_cdp_error)?;
        result["browserContextId"].as_str().map(String::from)
    } else {
        None
    };

    let outcome = with_sign_in_tab(
        cdp,
        "about:blank",
        browser_context.as_deref(),
        |cdp, target| {
            run_in_target(
                cdp,
                target,
                &config,
                &authorize_url,
                timeout_ms,
                err,
                cors_origins,
            )
        },
    );
    if let Some(ctx_id) = &browser_context {
        let _ = cdp.call(
            "Target.disposeBrowserContext",
            json!({ "browserContextId": ctx_id }),
            None,
        );
    }

    let captured = outcome?;

    if config.capture.at == CaptureAt::Network {
        if matches!(config.capture.from, CaptureFrom::Header | CaptureFrom::Body) {
            return Ok(Token {
                access_token: captured.value,
                refresh_token: None,
                expires_at: None,
                scope: None,
                token_type: None,
                fields: captured.fields,
            });
        }
        jerk_oauth::config::require_https_or_loopback(&captured.value).map_err(|e| OAuthError {
            exit: Exit::Error,
            message: format!("captured network URL: {e}"),
        })?;
    }

    let redirect_target = match &config.relay {
        Some(r) => Some(relay::relay_redirect_target(r)),
        None => Some(config.redirect_uri.clone()),
    };
    let expected_state = if jerk_oauth::config::expects_state(&config.authorize_url) {
        Some(state.as_str())
    } else {
        None
    };
    let result =
        if config.capture.at == CaptureAt::Callback && config.capture.from == CaptureFrom::Body {
            capture::parse_json_body(&captured.value, &config.capture.param, expected_state)
        } else {
            capture::parse_redirect(
                &captured.value,
                &config.capture.from,
                &config.capture.param,
                expected_state,
                if config.capture.at == CaptureAt::Network {
                    None
                } else {
                    redirect_target.as_deref()
                },
                None,
            )
        }
        .map_err(|e| OAuthError {
            exit: Exit::Error,
            message: match e {
                capture::CaptureError::IdpError { error, .. }
                    if matches!(
                        error.as_str(),
                        "access_denied"
                            | "invalid_request"
                            | "invalid_scope"
                            | "unauthorized_client"
                            | "unsupported_response_type"
                            | "server_error"
                            | "temporarily_unavailable"
                            | "login_required"
                            | "interaction_required"
                            | "consent_required"
                            | "account_selection_required"
                            | "invalid_client"
                            | "invalid_grant"
                            | "unsupported_grant_type"
                    ) =>
                {
                    format!("IdP error: {error}")
                }
                capture::CaptureError::IdpError { .. } => "IdP denied sign-in".into(),
                other => other.to_string(),
            },
        })?;

    if config.relay.is_some() {
        if let Some(received_nonce) = result.params.get("nonce") {
            let expected = relay::nonce_from_bytes(random_16);
            relay::verify_nonce(&expected, received_nonce).map_err(|e| OAuthError {
                exit: Exit::Error,
                message: e.to_string(),
            })?;
        }
    }

    oauth::token_from_capture(
        &config,
        &result,
        verifier.as_deref(),
        scope,
        now_secs,
        http_post,
    )
}

pub(crate) fn with_sign_in_tab<T>(
    cdp: &mut Cdp,
    url: &str,
    context: Option<&str>,
    run: impl FnOnce(&mut Cdp, &str) -> Result<T, OAuthError>,
) -> Result<T, OAuthError> {
    let mut params = json!({ "url": url, "background": false });
    if let Some(id) = context {
        params["browserContextId"] = json!(id);
    }
    let target = cdp
        .call("Target.createTarget", params, None)
        .map_err(map_cdp_error)?;
    let id = target["targetId"].as_str().ok_or_else(|| OAuthError {
        exit: Exit::Error,
        message: "Target.createTarget returned no targetId".into(),
    })?;
    let result = run(cdp, id);
    cdp.begin_teardown(Instant::now() + CLEANUP);
    let _ = cdp.call("Target.closeTarget", json!({ "targetId": id }), None);
    cdp.retire_private_sessions(Instant::now() + CLEANUP);
    result
}

fn settle<'a, T>(
    interception: &mut Interception<'a>,
    target: &str,
    wait: impl FnOnce(&mut Interception<'a>) -> Result<T, OAuthError>,
) -> Result<T, OAuthError> {
    let result = wait(interception).map_err(|e| {
        if tab_gone(interception, target) {
            OAuthError {
                exit: e.exit,
                message: "the sign-in tab was closed or detached".into(),
            }
        } else {
            e
        }
    });
    interception.begin_teardown(Instant::now() + CLEANUP);
    result
}

fn tab_gone(interception: &Interception<'_>, target: &str) -> bool {
    let session = interception.session_id();
    interception.events().iter().any(|event| {
        let params = &event["params"];
        match event["method"].as_str() {
            Some("Target.detachedFromTarget") => params["sessionId"] == session,
            Some("Target.targetDestroyed") => params["targetId"] == target,
            _ => false,
        }
    })
}

#[cfg(target_os = "wasi")]
pub(crate) fn capture_redirect(
    cdp: &mut Cdp,
    authorize_url: &str,
    redirect_uri: &str,
    timeout: Duration,
    err: &mut dyn Write,
) -> Result<zeroize::Zeroizing<String>, OAuthError> {
    with_sign_in_tab(cdp, "about:blank", None, |cdp, target| {
        let pattern = Pattern::request(redirect_pattern(redirect_uri));
        let mut interception =
            Interception::attach(cdp, target, &[pattern]).map_err(map_cdp_error)?;
        settle(&mut interception, target, |interception| {
            let session = interception.session_id().to_string();
            interception
                .notify(
                    "Page.navigate",
                    json!({ "url": authorize_url }),
                    Some(&session),
                )
                .map_err(map_cdp_error)?;
            let _ = writeln!(err, "jerk: sign-in opened in browser");
            let deadline = Instant::now() + timeout;
            loop {
                let paused = interception
                    .next(remaining_timeout(deadline)?)
                    .map_err(map_cdp_error)?
                    .ok_or_else(timeout_err)?;
                let url = zeroize::Zeroizing::new(paused.full_url());
                if !paused.is_response()
                    && paused.method == "GET"
                    && !url.contains(['\r', '\n'])
                    && capture::verify_redirect_uri(&url, redirect_uri, None).is_ok()
                {
                    interception
                        .decide(&paused, &Decision::Fulfill(Fulfill::signed_in()))
                        .map_err(map_cdp_error)?;
                    return Ok(url);
                }
                interception
                    .decide(&paused, &Decision::Fail(fetch::ErrorReason::Aborted))
                    .map_err(map_cdp_error)?;
            }
        })
    })
}

#[allow(clippy::too_many_arguments)]
fn run_in_target(
    cdp: &mut Cdp,
    target_id: &str,
    config: &OAuthConfig,
    authorize_url: &str,
    timeout_ms: u64,
    err: &mut dyn Write,
    cors_origins: &[String],
) -> Result<Captured, OAuthError> {
    let mut patterns = build_patterns(config);

    if patterns.is_empty() && config.capture.at != CaptureAt::Navigation {
        return Err(OAuthError {
            exit: Exit::Usage,
            message: "no fetch patterns to intercept".into(),
        });
    }

    if config.capture.at == CaptureAt::Navigation && patterns.is_empty() {
        patterns.push(Pattern::request("__jerk_placeholder_never_matches__"));
    }

    let mut interception =
        Interception::attach(cdp, target_id, &patterns).map_err(map_cdp_error)?;
    settle(&mut interception, target_id, |interception| {
        wait_in_target(
            interception,
            config,
            authorize_url,
            timeout_ms,
            err,
            cors_origins,
        )
    })
}

fn wait_in_target(
    interception: &mut Interception<'_>,
    config: &OAuthConfig,
    authorize_url: &str,
    timeout_ms: u64,
    err: &mut dyn Write,
    cors_origins: &[String],
) -> Result<Captured, OAuthError> {
    let session = interception.session_id().to_string();
    interception
        .call("Page.enable", json!({}), Some(&session))
        .map_err(map_cdp_error)?;

    let effective_redirect = config
        .relay
        .as_ref()
        .map(relay::relay_redirect_target)
        .unwrap_or_else(|| config.redirect_uri.clone());
    let redirect_base = redirect_base_url(&effective_redirect);
    let failed_get = matches!(
        config.capture.at,
        CaptureAt::Navigation | CaptureAt::Request | CaptureAt::Callback
    ) && matches!(
        config.capture.from,
        CaptureFrom::Query | CaptureFrom::Fragment
    ) && jerk_oauth::config::expects_state(&config.authorize_url)
        && url::Url::parse(&effective_redirect)
            .ok()
            .is_some_and(|url| {
                url.host_str()
                    .is_some_and(jerk_oauth::config::is_loopback_host)
            });
    interception
        .call(
            "Network.enable",
            json!({"maxPostDataSize": 0}),
            Some(&session),
        )
        .map_err(map_cdp_error)?;
    let mut page = SignInPage::new(authorize_url);
    let from = interception.events().len();
    let _ = writeln!(err, "jerk: sign-in opened in browser");

    interception
        .notify(
            "Page.navigate",
            json!({ "url": authorize_url }),
            Some(&session),
        )
        .map_err(map_cdp_error)?;

    let deadline = Instant::now() + Duration::from_millis(timeout_ms);

    let mut seen = from;
    loop {
        remaining_timeout(deadline)?;
        let Some(paused) = interception.next(Duration::ZERO).map_err(map_cdp_error)? else {
            let events = interception.events();
            if let Some(value) = (seen..events.len()).find_map(|i| {
                navigation_callback(
                    interception,
                    &events[from..=i],
                    config.capture.at == CaptureAt::Navigation,
                    failed_get,
                    &redirect_base,
                    cors_origins,
                )
            }) {
                return Ok(Captured {
                    value,
                    fields: BTreeMap::new(),
                });
            }
            let now = Instant::now();
            let guard = interception.guard();
            for event in &events[seen..] {
                page.observe(event, &session, now, |url, origin| {
                    guard.error_document(url, origin)
                });
            }
            seen = events.len();
            if let Some(message) = page.failure(now) {
                return Err(OAuthError {
                    exit: Exit::Error,
                    message,
                });
            }
            if !interception
                .pump(page.wake(deadline))
                .map_err(map_cdp_error)?
                && Instant::now() >= deadline
            {
                return Err(timeout_err());
            }
            continue;
        };
        if config.capture.at == CaptureAt::Callback {
            let origin = paused.header("origin");
            let allowed = origin.is_none_or(|o| cors_origins.iter().any(|allowed| allowed == o));
            if capture::verify_redirect_uri(&paused.full_url(), &redirect_base, None).is_err()
                || !allowed
            {
                interception
                    .decide(&paused, &Decision::Fail(fetch::ErrorReason::Aborted))
                    .map_err(map_cdp_error)?;
                continue;
            }
            if paused.method == "OPTIONS" {
                interception
                    .decide(&paused, &Decision::Fulfill(callback_response(204, origin)))
                    .map_err(map_cdp_error)?;
                continue;
            }
        }
        if config.capture.at == CaptureAt::Network {
            if let Some(value) = try_capture_network(&paused, config) {
                if let Some(fields) = capture_fields(interception, &paused, config) {
                    interception
                        .decide(&paused, &Decision::default())
                        .map_err(map_cdp_error)?;
                    return Ok(Captured { value, fields });
                }
            }
        } else if let Some(captured) = try_capture(&paused, config, &redirect_base) {
            let fulfill = if config.capture.at == CaptureAt::Callback {
                Decision::Fulfill(callback_response(200, paused.header("origin")))
            } else {
                match config.on_capture.as_ref() {
                    Some(jerk_oauth::config::OnCapture::Close) => {
                        Decision::Fail(cdp_client::fetch::ErrorReason::Aborted)
                    }
                    Some(jerk_oauth::config::OnCapture::Leave) => Decision::default(),
                    _ => Decision::Fulfill(Fulfill::signed_in()),
                }
            };
            interception
                .decide(&paused, &fulfill)
                .map_err(map_cdp_error)?;
            return Ok(Captured {
                value: captured,
                fields: BTreeMap::new(),
            });
        }

        let decision = if config.capture.at == CaptureAt::Callback {
            Decision::Fail(fetch::ErrorReason::Aborted)
        } else {
            rewrite_decision(&paused, config)
        };
        interception
            .decide(&paused, &decision)
            .map_err(map_cdp_error)?;
    }
}

fn navigation_callback(
    interception: &Interception<'_>,
    events: &[serde_json::Value],
    navigation: bool,
    failed_get: bool,
    redirect: &str,
    cors_origins: &[String],
) -> Option<String> {
    let (event, prior) = events.split_last()?;
    let session = interception.session_id();
    if event["sessionId"] != session || event["method"] != "Page.frameNavigated" {
        return None;
    }
    let frame = &event["params"]["frame"];
    if frame.get("parentId").is_some() {
        return None;
    }
    let guard = interception.guard();
    if guard.error_document(
        frame["url"].as_str()?,
        frame["securityOrigin"].as_str().unwrap_or(""),
    ) {
        return failed_get
            .then(|| failed_callback(prior, session, frame, redirect, cors_origins))?
            .filter(|url| !guard.url(url))
            .map(str::to_string);
    }
    navigation
        .then(|| fetch::navigation(guard, event))?
        .map(|nav| nav.url)
        .filter(|url| capture::verify_redirect_uri(url, redirect, None).is_ok())
}

fn failed_callback<'a>(
    events: &[serde_json::Value],
    session: &str,
    frame: &'a serde_json::Value,
    redirect: &str,
    cors_origins: &[String],
) -> Option<&'a str> {
    let frame_id = frame["id"].as_str()?;
    let url = frame["unreachableUrl"].as_str()?;
    capture::verify_redirect_uri(url, redirect, None).ok()?;
    let (i, request) = events.iter().enumerate().rev().find(|(_, e)| {
        e["sessionId"] == session
            && e["method"] == "Network.requestWillBeSent"
            && e["params"]["type"] == "Document"
            && e["params"]["frameId"] == frame_id
    })?;
    let params = &request["params"];
    let req = &params["request"];
    let target = req["url"].as_str()?;
    if req["method"] != "GET"
        || target.split('#').next() != url.split('#').next()
        || req["headers"].as_object()?.iter().any(|(k, v)| {
            k.eq_ignore_ascii_case("origin")
                && !cors_origins
                    .iter()
                    .any(|allowed| v.as_str() == Some(allowed))
        })
    {
        return None;
    }
    let id = params["requestId"].as_str()?;
    events[i + 1..]
        .iter()
        .any(|e| {
            let p = &e["params"];
            e["sessionId"] == session
                && e["method"] == "Network.loadingFailed"
                && p["requestId"] == id
                && p.get("blockedReason").is_none()
                && p["canceled"] != true
                && matches!(
                    p["errorText"].as_str(),
                    Some(
                        "net::ERR_CONNECTION_REFUSED"
                            | "net::ERR_NAME_NOT_RESOLVED"
                            | "net::ERR_ADDRESS_UNREACHABLE"
                    )
                )
        })
        .then_some(url)
}

fn callback_response(status: u16, origin: Option<&str>) -> Fulfill {
    let response = Fulfill::new(status)
        .header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        .header("Access-Control-Allow-Headers", "content-type")
        .header("Access-Control-Allow-Private-Network", "true")
        .header("Cache-Control", "no-store");
    match origin {
        Some(origin) => response.header("Access-Control-Allow-Origin", origin),
        None => response,
    }
}

fn try_capture(
    paused: &cdp_client::fetch::Paused,
    config: &OAuthConfig,
    redirect_base: &str,
) -> Option<String> {
    match config.capture.at {
        CaptureAt::Callback => {
            if paused.is_response() {
                return None;
            }
            if config.capture.from == CaptureFrom::Body {
                let body = paused.post_data.as_deref()?;
                if paused.method != "POST" || body.len() > 65536 {
                    return None;
                }
                String::from_utf8(body.to_vec()).ok()
            } else {
                (paused.method == "GET").then(|| paused.full_url())
            }
        }
        CaptureAt::Request => {
            let url = paused.full_url();
            if url.starts_with(redirect_base) {
                Some(url)
            } else {
                None
            }
        }
        CaptureAt::Response => {
            if !paused.is_response() {
                return None;
            }
            let location = paused.location()?;
            if location.starts_with(redirect_base) || location.contains(redirect_base) {
                Some(location)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn try_capture_network(paused: &cdp_client::fetch::Paused, config: &OAuthConfig) -> Option<String> {
    let capture_url = config.capture.url.as_deref()?;
    if !url_matches_pattern(&paused.url, capture_url) {
        return None;
    }
    match config.capture.from {
        CaptureFrom::Header => {
            let header_name = config.capture.header.as_deref()?;
            let value = paused.header(header_name)?;
            Some(value.to_string())
        }
        CaptureFrom::Body => {
            if config.capture.stage == Some(jerk_oauth::config::CaptureStage::Request) {
                if paused.is_response() {
                    return None;
                }
                return body_param(paused.post_data.as_deref()?, &config.capture.param);
            }
            if paused.error_reason.is_some() || !matches!(paused.status, Some(s) if s < 400) {
                return None;
            }
            body_param(paused.post_data.as_deref()?, &config.capture.param)
        }
        CaptureFrom::Query => Some(paused.full_url()),
        CaptureFrom::Url => Some(paused.full_url()),
        _ => None,
    }
}

fn capture_fields(
    interception: &mut Interception<'_>,
    paused: &cdp_client::fetch::Paused,
    config: &OAuthConfig,
) -> Option<BTreeMap<String, String>> {
    if config.capture.fields.is_empty() {
        return Some(BTreeMap::new());
    }
    let mut fields = BTreeMap::new();
    for (name, spec) in &config.capture.fields {
        fields.insert(name.clone(), field_value(interception, paused, spec)?);
    }
    Some(fields)
}

fn field_value(
    interception: &mut Interception<'_>,
    paused: &cdp_client::fetch::Paused,
    spec: &str,
) -> Option<String> {
    let (kind, rest) = spec.split_once(':')?;
    let value = match kind {
        "cookie" => cookie_from_header(paused.header("cookie").unwrap_or(""), rest)
            .or_else(|| cookie_from_network(interception, paused, rest)),
        "header" => paused
            .header(rest)
            .filter(|value| !value.is_empty())
            .map(str::to_string),
        "body" => body_param(paused.post_data.as_deref()?, rest),
        "query" => query_param(&paused.full_url(), rest),
        _ => None,
    };
    value.filter(|item| !item.is_empty())
}

pub(crate) fn cookie_from_header(header: &str, name: &str) -> Option<String> {
    header.split(';').find_map(|part| {
        let (key, value) = part.trim().split_once('=')?;
        (key.trim() == name && !value.trim().is_empty()).then(|| value.trim().to_string())
    })
}

fn cookie_from_network(
    interception: &mut Interception<'_>,
    paused: &cdp_client::fetch::Paused,
    name: &str,
) -> Option<String> {
    let session = interception.session_id().to_string();
    let result = interception
        .call(
            "Network.getCookies",
            json!({ "urls": [paused.url] }),
            Some(&session),
        )
        .ok()?;
    let cookies = result.get("cookies")?.as_array()?;
    cookies.iter().find_map(|cookie| {
        let key = cookie.get("name").and_then(|value| value.as_str())?;
        let value = cookie.get("value").and_then(|item| item.as_str())?;
        (key == name && !value.is_empty()).then(|| value.to_string())
    })
}

fn query_param(url: &str, name: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok()?;
    parsed
        .query_pairs()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
        .filter(|value| !value.is_empty())
}

fn body_param(body: &[u8], param: &str) -> Option<String> {
    let value = match serde_json::from_slice::<serde_json::Value>(body) {
        Ok(json) => json.get(param)?.as_str()?.to_string(),
        Err(_) => url::form_urlencoded::parse(body)
            .find(|(name, _)| name == param)?
            .1
            .into_owned(),
    };
    (!value.is_empty()).then_some(value)
}

fn rewrite_decision(paused: &cdp_client::fetch::Paused, config: &OAuthConfig) -> Decision {
    if paused.is_response() {
        return Decision::default();
    }
    let rewritten = rewrite::apply_rewrites(&paused.url, &config.rewrite);
    if rewritten != paused.url {
        Decision::Continue(Overrides {
            url: Some(rewritten),
            ..Overrides::default()
        })
    } else {
        Decision::default()
    }
}

pub(crate) fn rendered_capture_url(
    url: &str,
    vars: &[(&str, &str)],
    client_secret: Option<&str>,
) -> Result<String, OAuthError> {
    let mut pairs = vars.to_vec();
    if let Some(secret) = client_secret {
        pairs.push(("client_secret", secret));
    }
    let rendered = template::render(url, &pairs);
    if let Some(name) = leftover_placeholder(&rendered) {
        let message = if name.is_empty() {
            "capture.url has an unclosed placeholder".to_string()
        } else {
            format!("capture.url still has placeholder {{{name}}}")
        };
        return Err(OAuthError {
            exit: Exit::Usage,
            message,
        });
    }
    Ok(rendered)
}

fn leftover_placeholder(template: &str) -> Option<String> {
    let start = template.find('{')?;
    let rest = &template[start + 1..];
    match rest.find('}') {
        None => Some(String::new()),
        Some(end) => Some(rest[..end].to_string()),
    }
}

fn build_patterns(config: &OAuthConfig) -> Vec<Pattern> {
    let mut patterns = Vec::new();

    for rule in &config.rewrite {
        patterns.push(Pattern::request(format!("*{}*", rule.match_pattern)));
    }

    match config.capture.at {
        CaptureAt::Request | CaptureAt::Callback => {
            let effective = match &config.relay {
                Some(r) => relay::relay_redirect_target(r),
                None => config.redirect_uri.clone(),
            };
            let pattern = redirect_pattern(&effective);
            patterns.push(Pattern::request(pattern));
        }
        CaptureAt::Response => {
            let pattern = authorize_host_pattern(&config.authorize_url);
            patterns.push(Pattern::response(pattern));
        }
        CaptureAt::Network => {
            if let Some(url) = &config.capture.url {
                let on_request = config.capture.from != CaptureFrom::Body
                    || config.capture.stage == Some(jerk_oauth::config::CaptureStage::Request);
                patterns.push(if on_request {
                    Pattern::request(url.clone())
                } else {
                    Pattern::response(url.clone())
                });
            }
        }
        CaptureAt::Navigation => {}
    }

    patterns
}

fn redirect_pattern(redirect_uri: &str) -> String {
    match redirect_uri.find('?') {
        Some(i) => format!("{}*", &redirect_uri[..i]),
        None => format!("{redirect_uri}*"),
    }
}

fn authorize_host_pattern(authorize_url: &str) -> String {
    match url::Url::parse(authorize_url) {
        Ok(parsed) => format!(
            "{}://{}/*",
            parsed.scheme(),
            parsed.host_str().unwrap_or("*")
        ),
        Err(_) => "*".to_string(),
    }
}

fn redirect_base_url(redirect_uri: &str) -> String {
    match redirect_uri.find('?') {
        Some(i) => redirect_uri[..i].to_string(),
        None => redirect_uri.to_string(),
    }
}

fn url_matches_pattern(url: &str, pattern: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    let parts: Vec<&str> = pattern.split('*').collect();
    if parts.len() == 1 {
        return url == pattern;
    }
    let mut pos = 0;
    for (i, part) in parts.iter().enumerate() {
        if part.is_empty() {
            continue;
        }
        match url[pos..].find(part) {
            Some(found) => {
                if i == 0 && found != 0 {
                    return false;
                }
                pos += found + part.len();
            }
            None => return false,
        }
    }
    if !parts.last().unwrap_or(&"").is_empty() {
        return pos == url.len();
    }
    true
}

fn remaining_timeout(deadline: Instant) -> Result<Duration, OAuthError> {
    deadline
        .checked_duration_since(Instant::now())
        .ok_or_else(timeout_err)
}

fn timeout_err() -> OAuthError {
    OAuthError {
        exit: Exit::Error,
        message: "timed out waiting for sign-in".into(),
    }
}

pub(crate) fn is_blocked_error(message: &str) -> bool {
    message.contains("BlockedByClient") || message.starts_with("slicc: refused:")
}

pub(crate) fn map_cdp_error(message: String) -> OAuthError {
    let reason = without_queries(message.trim_end());
    if is_blocked_error(&message) {
        OAuthError {
            exit: Exit::Usage,
            message: format!("sign-in blocked by browser: {reason}"),
        }
    } else {
        OAuthError {
            exit: Exit::Error,
            message: reason,
        }
    }
}

fn without_queries(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for piece in text.split_inclusive(char::is_whitespace) {
        let word = piece.trim_end_matches(char::is_whitespace);
        out.push_str(&without_query(word));
        out.push_str(&piece[word.len()..]);
    }
    out
}

fn without_query(word: &str) -> String {
    let mut out = String::with_capacity(word.len());
    let mut rest = word;
    while let Some(at) = rest.find("://") {
        out.push_str(&rest[..at + 3]);
        let tail = &rest[at + 3..];
        let host = tail.find(['/', '?', '#']).unwrap_or(tail.len());
        let tail = &tail[tail[..host].rfind('@').map_or(0, |i| i + 1)..];
        if let Some(query) = tail.find(['?', '#']) {
            let kept = tail.trim_end_matches(['"', '\'', '>', ')', ']']).len();
            out.push_str(&tail[..query]);
            out.push_str(&tail[kept.max(query)..]);
            return out;
        }
        rest = tail;
    }
    out.push_str(rest);
    out
}
