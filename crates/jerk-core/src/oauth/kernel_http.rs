use std::io::{ErrorKind, Read, Write};
use std::time::{Duration, Instant};

pub fn request(
    method: &str,
    url: &str,
    body: &str,
    content_type: &str,
) -> Result<super::McpProbeResult, String> {
    jerk_oauth::config::require_https_or_loopback(url)
        .map_err(|_| "HTTP requires https or loopback".to_string())?;
    let agent = wasix_net::http::Agent::builder()
        .redirects(0)
        .timeout(Duration::from_secs(30))
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .timeout_write(Duration::from_secs(30))
        .build();
    let response = agent
        .request(method, url)
        .header("Content-Type", content_type)
        .header("Accept", "application/json")
        .send(body.as_bytes())
        .map_err(|_| "HTTP request failed".to_string())?;
    let status = response.status();
    if (300..400).contains(&status) {
        return Err("HTTP redirect refused for OAuth credentials".into());
    }
    let www_authenticate = response.header("www-authenticate").map(String::from);
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "cannot read HTTP response".to_string())?;
    if bytes.len() > 1024 * 1024 {
        return Err("HTTP response exceeds 1 MiB".into());
    }
    let mut body =
        String::from_utf8(bytes).map_err(|_| "HTTP response is not UTF-8".to_string())?;
    if let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&body) {
        if value.get("device_code").is_some() {
            value["interval"] = serde_json::json!(value["interval"].as_u64().unwrap_or(5).max(1));
            body = value.to_string();
        }
        if value.get("error").is_some() {
            let error = value["error"]
                .as_str()
                .filter(|code| {
                    matches!(
                        *code,
                        "authorization_pending"
                            | "slow_down"
                            | "expired_token"
                            | "access_denied"
                            | "invalid_grant"
                            | "invalid_client"
                            | "invalid_scope"
                            | "unsupported_grant_type"
                    )
                })
                .unwrap_or("oauth_error");
            body = serde_json::json!({"error": error}).to_string();
        }
    }
    Ok(super::McpProbeResult {
        status,
        www_authenticate,
        body,
    })
}

const HEAD_MAX: usize = 64 << 10;
const LIMIT: Duration = Duration::from_secs(15);
const FAILED: &str = "HTTP request failed";
const MALFORMED: &str = "malformed HTTP response";
const TIMED_OUT: &str = "no complete answer in time";

pub struct Fetched {
    pub status: u16,
    pub location: Option<String>,
    pub rate_limited: bool,
    pub body: Vec<u8>,
}

fn proxy(scheme: &str) -> Result<(String, u16), String> {
    let names: &[&str] = if scheme == "https" {
        &["https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"]
    } else {
        &["http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"]
    };
    let named = names
        .iter()
        .find_map(|name| std::env::var(name).ok().filter(|v| !v.trim().is_empty()))
        .ok_or_else(|| "the kernel names no fetch proxy (https_proxy)".to_string())?;
    let named = named.trim();
    let text = if named.contains("://") {
        named.to_string()
    } else {
        format!("http://{named}")
    };
    url::Url::parse(&text)
        .ok()
        .filter(|parsed| parsed.scheme() == "http")
        .and_then(|parsed| Some((parsed.host_str()?.to_string(), parsed.port().unwrap_or(80))))
        .ok_or_else(|| "the kernel's fetch proxy is not an http:// address".to_string())
}

fn left(deadline: Instant) -> Result<Duration, String> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|rest| !rest.is_zero())
        .ok_or_else(|| TIMED_OUT.to_string())
}

fn more(
    stream: &mut wasix_net::TcpStream,
    into: &mut Vec<u8>,
    deadline: Instant,
) -> Result<usize, String> {
    stream
        .set_read_timeout(Some(left(deadline)?))
        .map_err(|_| FAILED.to_string())?;
    let mut buf = [0u8; 16 << 10];
    match stream.read(&mut buf) {
        Ok(n) => {
            into.extend_from_slice(&buf[..n]);
            left(deadline)?;
            Ok(n)
        }
        Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
            Err(TIMED_OUT.to_string())
        }
        Err(_) => Err(FAILED.to_string()),
    }
}

struct Head {
    status: u16,
    fields: Vec<(String, String)>,
}

impl Head {
    fn field(&self, name: &str) -> Option<&str> {
        self.fields
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }
}

fn parse_head(bytes: &[u8]) -> Option<Head> {
    if !bytes
        .iter()
        .all(|b| matches!(b, b'\t' | b'\r' | b'\n' | 0x20..=0x7e))
    {
        return None;
    }
    let text = std::str::from_utf8(bytes).ok()?;
    if text.replace("\r\n", "").contains(['\r', '\n']) {
        return None;
    }
    let mut lines = text.split("\r\n");
    let mut status = lines.next()?.splitn(3, ' ');
    let version = status.next()?;
    let code = status.next()?;
    if !matches!(version, "HTTP/1.0" | "HTTP/1.1")
        || code.len() != 3
        || !code.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let status: u16 = code.parse().ok().filter(|code| (200..600).contains(code))?;
    let mut fields = Vec::new();
    for line in lines {
        let (name, value) = line.split_once(':')?;
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_graphic()) {
            return None;
        }
        fields.push((name.to_ascii_lowercase(), value.trim().to_string()));
    }
    Some(Head { status, fields })
}

pub fn fetch(
    url: &str,
    headers: &[(&str, &str)],
    cap: u64,
    timeout: Duration,
) -> Result<Fetched, String> {
    let deadline = Instant::now() + timeout.min(LIMIT);
    let target = url::Url::parse(url).map_err(|_| FAILED.to_string())?;
    let host = target.host_str().ok_or_else(|| FAILED.to_string())?;
    let authority = match target.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    };
    let (proxy_host, proxy_port) = proxy(target.scheme())?;
    let addr = wasix_net::resolve(&proxy_host, proxy_port)
        .ok()
        .and_then(|found| found.into_iter().next())
        .ok_or_else(|| FAILED.to_string())?;
    let mut stream = wasix_net::TcpStream::connect_timeout(&addr, left(deadline)?)
        .map_err(|_| FAILED.to_string())?;
    let mut request = format!("GET {target} HTTP/1.0\r\nHost: {authority}\r\n");
    for (name, value) in headers {
        request.push_str(&format!("{name}: {value}\r\n"));
    }
    request.push_str("Connection: close\r\n\r\n");
    stream
        .set_write_timeout(Some(left(deadline)?))
        .and_then(|()| stream.write_all(request.as_bytes()))
        .map_err(|_| FAILED.to_string())?;
    let mut data = Vec::new();
    let end = loop {
        if let Some(at) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            break at;
        }
        if data.len() > HEAD_MAX {
            return Err("the response head is over 64 KiB".to_string());
        }
        if more(&mut stream, &mut data, deadline)? == 0 {
            return Err(FAILED.to_string());
        }
    };
    if end > HEAD_MAX {
        return Err("the response head is over 64 KiB".to_string());
    }
    let head = parse_head(&data[..end]).ok_or_else(|| MALFORMED.to_string())?;
    if head.field("transfer-encoding").is_some() {
        return Err(MALFORMED.to_string());
    }
    let length = match head.field("content-length") {
        Some(text) => Some(text.parse::<u64>().map_err(|_| MALFORMED.to_string())?),
        None => None,
    };
    let mut body = data.split_off(end + 4);
    loop {
        if let Some(length) = length.filter(|length| body.len() as u64 >= *length) {
            body.truncate(length as usize);
        }
        if body.len() as u64 > cap {
            return Err(format!("the response is over {cap} bytes"));
        }
        if length.is_some_and(|length| body.len() as u64 == length) {
            break;
        }
        if more(&mut stream, &mut body, deadline)? == 0 {
            if length.is_some() {
                return Err(FAILED.to_string());
            }
            break;
        }
    }
    Ok(Fetched {
        status: head.status,
        location: head.field("location").map(str::to_string),
        rate_limited: head.field("x-ratelimit-remaining") == Some("0"),
        body,
    })
}
