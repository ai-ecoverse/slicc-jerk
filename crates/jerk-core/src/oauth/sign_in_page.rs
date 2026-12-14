use serde_json::Value;
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

const SETTLE: Duration = Duration::from_secs(2);

struct Response {
    url: String,
    status: u64,
    challenge: bool,
}

struct Ended {
    frame: String,
    host: String,
    status: u64,
    loaded: Option<Instant>,
}

pub(crate) struct SignInPage {
    host: Option<String>,
    responses: BTreeMap<String, Response>,
    ended: Option<Ended>,
}

impl SignInPage {
    pub(crate) fn new(authorize_url: &str) -> Self {
        Self {
            host: host(authorize_url),
            responses: BTreeMap::new(),
            ended: None,
        }
    }

    pub(crate) fn observe(
        &mut self,
        event: &Value,
        session: &str,
        now: Instant,
        error_document: impl Fn(&str, &str) -> bool,
    ) {
        if event["sessionId"] != session {
            return;
        }
        let params = &event["params"];
        match event["method"].as_str() {
            Some("Network.requestWillBeSent") if params["type"] == "Document" => {
                let Some(frame) = params["frameId"].as_str() else {
                    return;
                };
                self.responses.remove(frame);
                if self
                    .ended
                    .as_ref()
                    .is_some_and(|ended| ended.frame == frame)
                {
                    self.ended = None;
                }
            }
            Some("Network.responseReceived") if params["type"] == "Document" => {
                let response = &params["response"];
                if let (Some(frame), Some(url), Some(status)) = (
                    params["frameId"].as_str(),
                    response["url"].as_str(),
                    response["status"].as_u64(),
                ) {
                    let challenge = response["headers"].as_object().is_some_and(|headers| {
                        headers.iter().any(|(name, value)| {
                            name.eq_ignore_ascii_case("cf-mitigated") && value == "challenge"
                        })
                    });
                    self.responses.insert(
                        frame.to_string(),
                        Response {
                            url: url.to_string(),
                            status,
                            challenge,
                        },
                    );
                }
            }
            Some("Page.frameNavigated") if params["frame"].get("parentId").is_none() => {
                self.ended = self.commit(&params["frame"], error_document);
            }
            Some("Page.loadEventFired") => {
                if let Some(ended) = self.ended.as_mut() {
                    ended.loaded.get_or_insert(now);
                }
            }
            _ => {}
        }
    }

    fn commit(&self, frame: &Value, error_document: impl Fn(&str, &str) -> bool) -> Option<Ended> {
        let id = frame["id"].as_str()?;
        let url = frame["url"].as_str()?;
        let url = if error_document(url, frame["securityOrigin"].as_str().unwrap_or("")) {
            frame["unreachableUrl"].as_str()?
        } else {
            url
        };
        let response = self.responses.get(id)?;
        let committed = host(url)?;
        (response.status >= 400
            && !response.challenge
            && document(&response.url) == document(url)
            && self.host.as_deref() == Some(committed.as_str()))
        .then(|| Ended {
            frame: id.to_string(),
            host: committed,
            status: response.status,
            loaded: None,
        })
    }

    pub(crate) fn wake(&self, deadline: Instant) -> Instant {
        self.ended
            .as_ref()
            .and_then(|ended| ended.loaded)
            .map_or(deadline, |loaded| deadline.min(loaded + SETTLE))
    }

    pub(crate) fn failure(&self, now: Instant) -> Option<String> {
        let ended = self.ended.as_ref()?;
        (now >= ended.loaded? + SETTLE).then(|| {
            format!(
                "the sign-in page on {} answered HTTP {}",
                ended.host, ended.status
            )
        })
    }
}

fn host(url: &str) -> Option<String> {
    url::Url::parse(url).ok()?.host_str().map(str::to_string)
}

fn document(url: &str) -> &str {
    url.split('#').next().unwrap_or(url)
}
