use crate::paths::Env;
use jerk_oauth::config::OAuthConfig;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::collections::BTreeMap;
use std::fmt;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Read {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ini: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub json: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pointer: Option<String>,
}

impl Read {
    pub fn path(&self) -> &str {
        [&self.ini, &self.file, &self.json]
            .into_iter()
            .flatten()
            .next()
            .map_or("", String::as_str)
    }

    fn texts(&self) -> impl Iterator<Item = &str> {
        [&self.ini, &self.key, &self.file, &self.json, &self.pointer]
            .into_iter()
            .flatten()
            .map(String::as_str)
    }
}

fn validate_read(label: &str, read: &Read, messages: &mut Vec<String>) {
    let forms = [&read.ini, &read.file, &read.json]
        .into_iter()
        .filter(|f| f.is_some())
        .count();
    if forms != 1 {
        messages.push(format!(
            "{label}: read needs exactly one of ini, file or json"
        ));
    }
    match (&read.ini, &read.key) {
        (Some(_), None) => messages.push(format!("{label}: read.ini needs key")),
        (None, Some(_)) => messages.push(format!("{label}: read.key only applies to ini")),
        _ => {}
    }
    match (&read.json, &read.pointer) {
        (Some(_), None) => messages.push(format!("{label}: read.json needs pointer")),
        (None, Some(_)) => messages.push(format!("{label}: read.pointer only applies to json")),
        (Some(_), Some(pointer)) if !pointer.starts_with('/') => messages.push(format!(
            "{label}: read.pointer {pointer:?} must start with /"
        )),
        _ => {}
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Lookup {
    pub run: Vec<String>,
    #[serde(default)]
    pub items: String,
    pub prefix: String,
    pub id: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Verb {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read: Option<Read>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parse: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub fields: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expiry: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lookup: Option<Lookup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_version: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub interactive: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub link: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub oauth: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub keep: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub echo: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ask: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requires: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub needs: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unless: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub at_file: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct VerbChain(pub Vec<Verb>);

impl VerbChain {
    pub fn iter(&self) -> std::slice::Iter<'_, Verb> {
        self.0.iter()
    }
}

impl Serialize for VerbChain {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self.0.as_slice() {
            [only] => only.serialize(serializer),
            many => many.serialize(serializer),
        }
    }
}

impl<'de> Deserialize<'de> for VerbChain {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let verbs = match toml::Value::deserialize(deserializer)? {
            toml::Value::Array(items) => items
                .into_iter()
                .map(Verb::deserialize)
                .collect::<Result<Vec<_>, _>>(),
            other => Verb::deserialize(other).map(|verb| vec![verb]),
        };
        verbs.map(VerbChain).map_err(serde::de::Error::custom)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoginMode {
    Redirect,
    Device,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CliLogin {
    pub mode: LoginMode,
    pub args: Vec<String>,
    pub authorize_prefix: String,
    pub redirect_uri: Option<String>,
    pub requires_cli: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub remove_env: Vec<String>,
    pub url_timeout: Option<String>,
    pub timeout: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Provider {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kernel_login: Option<CliLogin>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub env: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub domains: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requires: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub locked: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_age: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub store: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cors_origins: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lease_via: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub get: Option<VerbChain>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<VerbChain>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scopes: Option<VerbChain>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<VerbChain>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub create: Option<VerbChain>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drop: Option<VerbChain>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oauth: Option<toml::Table>,
}

fn is_false(value: &bool) -> bool {
    !value
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    #[serde(default)]
    providers: BTreeMap<String, Provider>,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Layer {
    BuiltIn,
    Mcp,
    Url,
    System,
    User,
    Explicit,
}

impl Layer {
    pub fn label(&self) -> &'static str {
        match self {
            Layer::BuiltIn => "built-in",
            Layer::Mcp => "mcp.json",
            Layer::Url => "mcp:url",
            Layer::System => "system",
            Layer::User => "user",
            Layer::Explicit => "explicit",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Source {
    pub layer: Layer,
    pub path: Option<PathBuf>,
}

impl fmt::Display for Source {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.path {
            Some(path) => write!(f, "{}", path.display()),
            None => write!(f, "{}", self.layer.label()),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub id: String,
    pub provider: Provider,
    pub source: Source,
    pub oauth_config: Option<OAuthConfig>,
}

impl Entry {
    pub fn is_mcp(&self) -> bool {
        self.provider.kind.as_deref() == Some("mcp") || self.id.starts_with("mcp:")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Level {
    Error,
    Warning,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Problem {
    pub level: Level,
    pub source: String,
    pub provider: Option<String>,
    pub message: String,
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let level = match self.level {
            Level::Error => "error",
            Level::Warning => "warning",
        };
        match &self.provider {
            Some(id) => write!(f, "{level}: {}: {id}: {}", self.source, self.message),
            None => write!(f, "{level}: {}: {}", self.source, self.message),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Config {
    pub providers: BTreeMap<String, Entry>,
    pub problems: Vec<Problem>,
}

impl Config {
    pub fn has_errors(&self) -> bool {
        self.problems.iter().any(|p| p.level == Level::Error)
    }

    pub fn get(&self, id: &str) -> Option<&Entry> {
        self.providers.get(id)
    }
}

pub const TEMPLATE_VARS: [&str; 5] = ["scope", "id", "name", "expires", "user"];

pub fn layer_files(env: &Env, explicit: Option<&str>) -> (Vec<Source>, Vec<Problem>) {
    let mut sources = Vec::new();
    let mut problems = Vec::new();
    let system = env.system_dir();
    match std::fs::read_dir(&system) {
        Ok(dir) => {
            let mut files: Vec<PathBuf> = dir
                .filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|ext| ext == "toml"))
                .collect();
            files.sort();
            sources.extend(files.into_iter().map(|path| Source {
                layer: Layer::System,
                path: Some(path),
            }));
        }
        Err(e) if missing(&e) => {}
        Err(e) => problems.push(Problem {
            level: Level::Error,
            source: system.display().to_string(),
            provider: None,
            message: format!("cannot read the system directory: {e}"),
        }),
    }
    if let Some(old) = env.legacy_system_dir() {
        problems.extend(legacy_system_problem(&old, &system));
    }
    sources.push(Source {
        layer: Layer::User,
        path: Some(env.user_file()),
    });
    if let Some(path) = env.explicit_file(explicit) {
        sources.push(Source {
            layer: Layer::Explicit,
            path: Some(path),
        });
    }
    (sources, problems)
}

pub fn legacy_system_problem(old: &Path, system: &Path) -> Option<Problem> {
    (old != system && old.is_dir()).then(|| Problem {
        level: Level::Warning,
        source: old.display().to_string(),
        provider: None,
        message: format!(
            "is no longer read; move its providers to {}",
            system.display()
        ),
    })
}

#[cfg(target_os = "wasi")]
pub(crate) fn missing(e: &std::io::Error) -> bool {
    e.kind() == std::io::ErrorKind::NotFound || e.raw_os_error() == Some(76)
}

#[cfg(not(target_os = "wasi"))]
pub(crate) fn missing(e: &std::io::Error) -> bool {
    e.kind() == std::io::ErrorKind::NotFound
}

pub fn load(env: &Env, explicit: Option<&str>) -> Config {
    let mut config = Config::default();
    merge(&mut config, builtin_source(), crate::builtin::BUILTIN);
    let (mcp_entries, mcp_problems) = crate::mcp_config::load_mcp_providers(env);
    config.problems.extend(mcp_problems);
    for entry in mcp_entries {
        if !config.providers.contains_key(&entry.id) {
            config.providers.insert(entry.id.clone(), entry);
        }
    }
    let (sources, problems) = layer_files(env, explicit);
    config.problems.extend(problems);
    for source in sources {
        let path = source.path.clone().unwrap_or_default();
        match std::fs::read_to_string(&path) {
            Ok(text) => merge(&mut config, source, &text),
            Err(e)
                if e.kind() == std::io::ErrorKind::NotFound && source.layer != Layer::Explicit => {}
            Err(e) => config.problems.push(Problem {
                level: Level::Error,
                source: source.to_string(),
                provider: None,
                message: format!("cannot read: {e}"),
            }),
        }
    }
    config
}

fn builtin_source() -> Source {
    Source {
        layer: Layer::BuiltIn,
        path: None,
    }
}

pub fn merge(config: &mut Config, source: Source, text: &str) {
    let file: File = match toml::from_str(text) {
        Ok(file) => file,
        Err(e) => {
            let raw = e.message().to_string();
            let sanitized =
                if raw.contains("unknown") || raw.contains("invalid") || raw.contains("expected") {
                    sanitize_oauth_serde_error(&raw)
                } else {
                    raw
                };
            config.problems.push(Problem {
                level: Level::Error,
                source: source.to_string(),
                provider: None,
                message: sanitized,
            });
            return;
        }
    };
    for (id, provider) in file.providers {
        let problems = validate(&id, &provider, &source);
        let failed = problems.iter().any(|p| p.level == Level::Error);
        config.problems.extend(problems);
        if failed {
            continue;
        }
        if let Some(existing) = config.providers.get(&id) {
            if existing.provider.locked {
                config.problems.push(Problem {
                    level: Level::Warning,
                    source: source.to_string(),
                    provider: Some(id.clone()),
                    message: format!("locked by {}; this definition is ignored", existing.source),
                });
                continue;
            }
        }
        let problems_before = config.problems.len();
        let oauth_config = parse_oauth(&id, &provider, &source, &mut config.problems);
        let oauth_failed = config.problems[problems_before..]
            .iter()
            .any(|p| p.level == Level::Error);
        if oauth_failed {
            continue;
        }
        config.providers.insert(
            id.clone(),
            Entry {
                id,
                provider,
                source: source.clone(),
                oauth_config,
            },
        );
    }
}

fn sanitize_oauth_serde_error(msg: &str) -> String {
    if msg.contains("unknown variant") {
        return "invalid configuration".into();
    }
    for (needle, kind) in [
        ("unknown field `", "invalid"),
        ("missing field `", "missing"),
    ] {
        if let Some(raw) = extract_between(msg, needle, "`") {
            return match jerk_oauth::config::safe_field_name(raw) {
                Some(name) => format!("{kind} field {name}"),
                None => format!("{kind} field"),
            };
        }
    }
    "invalid configuration".into()
}

fn extract_between<'a>(haystack: &'a str, prefix: &str, suffix: &str) -> Option<&'a str> {
    let start = haystack.find(prefix)? + prefix.len();
    let rest = &haystack[start..];
    let end = rest.find(suffix)?;
    Some(&rest[..end])
}

fn parse_oauth(
    id: &str,
    provider: &Provider,
    source: &Source,
    problems: &mut Vec<Problem>,
) -> Option<OAuthConfig> {
    let table = provider.oauth.as_ref()?;
    let value = toml::Value::Table(table.clone());
    let config: OAuthConfig = match value.try_into() {
        Ok(c) => c,
        Err(e) => {
            let raw = e.to_string();
            let sanitized = sanitize_oauth_serde_error(&raw);
            problems.push(Problem {
                level: Level::Error,
                source: source.to_string(),
                provider: Some(id.to_string()),
                message: format!("oauth: {sanitized}"),
            });
            return None;
        }
    };
    let errors = jerk_oauth::config::validate(&config);
    if !errors.is_empty() {
        for err in errors {
            problems.push(Problem {
                level: Level::Error,
                source: source.to_string(),
                provider: Some(id.to_string()),
                message: format!("oauth: {err}"),
            });
        }
        return None;
    }
    let mut field_errors = false;
    for name in config.capture.fields.keys() {
        if provider.env.first().map(String::as_str) == Some(name.as_str()) {
            field_errors = true;
            problems.push(Problem {
                level: Level::Error,
                source: source.to_string(),
                provider: Some(id.to_string()),
                message: format!("oauth: capture field {name} is the primary env name"),
            });
        } else if !provider.env.iter().any(|item| item == name) {
            field_errors = true;
            problems.push(Problem {
                level: Level::Error,
                source: source.to_string(),
                provider: Some(id.to_string()),
                message: format!("oauth: capture field {name} is not listed in env"),
            });
        }
    }
    let mut placeholder_errors = false;
    for message in undeclared_oauth_placeholders(provider, &config) {
        placeholder_errors = true;
        problems.push(Problem {
            level: Level::Error,
            source: source.to_string(),
            provider: Some(id.to_string()),
            message,
        });
    }
    if field_errors || placeholder_errors {
        return None;
    }
    Some(config)
}

fn undeclared_oauth_placeholders(provider: &Provider, config: &OAuthConfig) -> Vec<String> {
    let mut messages = Vec::new();
    let mut check = |label: &str, template: &str| {
        for name in jerk_oauth::template::extra_placeholders(template) {
            if !provider.params.contains_key(&name) {
                messages.push(format!(
                    "oauth: {label} placeholder {{{name}}} is not a provider param"
                ));
            }
        }
    };
    check("authorize_url", &config.authorize_url);
    if let Some(url) = &config.capture.url {
        check("capture.url", url);
    }
    messages
}

pub const RESERVED: [&str; 2] = ["upgrade", "update"];

pub fn validate(id: &str, provider: &Provider, source: &Source) -> Vec<Problem> {
    let mut messages = Vec::new();
    let is_mcp = id.starts_with("mcp:");
    if !valid_id(id) {
        messages.push(
            "the id must be lower-case letters, digits and dashes, starting with a letter or digit, or mcp:<name>"
                .to_string(),
        );
    }
    if RESERVED.contains(&id) {
        messages.push(format!(
            "{id} is a jerk command, so no provider can use it as its id"
        ));
    }
    if let Some(login) = &provider.kernel_login {
        validate_login(login, provider, is_mcp, &mut messages);
    }
    if provider.locked && source.layer != Layer::System {
        messages.push("locked only applies in system files".to_string());
    }
    if provider.env.is_empty() && !is_mcp {
        messages.push("env needs at least one name".to_string());
    }
    for name in &provider.env {
        if !valid_env(name) {
            messages.push(format!(
                "env name {name:?} is not a valid environment variable name"
            ));
        }
    }
    for domain in &provider.domains {
        if !valid_domain(domain) {
            messages.push(format!("domain {domain:?} must be an exact host name"));
        }
    }
    if let Some(value) = &provider.max_age {
        if parse_duration(value).is_none() {
            messages.push("max_age is not a valid duration such as 50m".to_string());
        }
    }
    if let Some(value) = &provider.store {
        if value != "keyring" && value != "file" {
            messages.push("store must be keyring or file".to_string());
        }
    }
    if let Some(value) = &provider.lease_via {
        if value != "get" && value != "create" {
            messages.push("lease_via must be get or create".to_string());
        }
        let revocable = provider.create.as_ref().is_some_and(|c| {
            c.iter()
                .any(|v| v.parse.is_some() && (v.id.is_some() || v.lookup.is_some()))
        });
        if value == "create" && !revocable {
            messages.push(
                "lease_via = \"create\" needs a create with parse and an id or lookup, so the lease can be revoked"
                    .to_string(),
            );
        }
    }
    let has_cli_get = provider
        .get
        .as_ref()
        .is_some_and(|c| c.iter().any(|v| !v.oauth));
    if !has_cli_get && provider.oauth.is_none() && !is_mcp {
        messages.push("needs a get command or an oauth block".to_string());
    }
    for (name, chain) in verb_chains(provider) {
        for (i, verb) in chain.iter().enumerate() {
            validate_verb(name, verb, i, chain.0.len(), provider, &mut messages);
        }
    }
    messages
        .into_iter()
        .map(|message| Problem {
            level: Level::Error,
            source: source.to_string(),
            provider: Some(id.to_string()),
            message,
        })
        .collect()
}

pub fn verb_chains(provider: &Provider) -> Vec<(&'static str, &VerbChain)> {
    [
        ("get", &provider.get),
        ("list", &provider.list),
        ("scopes", &provider.scopes),
        ("user", &provider.user),
        ("create", &provider.create),
        ("drop", &provider.drop),
    ]
    .into_iter()
    .filter_map(|(name, chain)| chain.as_ref().map(|c| (name, c)))
    .collect()
}

pub fn verbs(provider: &Provider) -> Vec<(&'static str, &Verb)> {
    verb_chains(provider)
        .into_iter()
        .flat_map(|(name, chain)| chain.iter().map(move |v| (name, v)))
        .collect()
}

fn validate_verb(
    name: &str,
    verb: &Verb,
    step: usize,
    chain_len: usize,
    provider: &Provider,
    messages: &mut Vec<String>,
) {
    let label = if chain_len > 1 {
        format!("{name}[{step}]")
    } else {
        name.to_string()
    };
    if verb.oauth {
        if !["get", "create", "drop"].contains(&name) {
            messages.push(format!(
                "{label}: oauth = true only applies to get, create and drop"
            ));
        }
        let fields = toml::Value::try_from(verb).unwrap_or(toml::Value::Table(toml::Table::new()));
        for field in fields.as_table().into_iter().flat_map(|t| t.keys()) {
            if field != "oauth" && field != "needs" && field != "unless" {
                messages.push(format!("{label}: oauth = true cannot have {field}"));
            }
        }
        if provider.oauth.is_none() {
            messages.push(format!("{label}: oauth = true but no [oauth] block"));
        }
    }
    for name in verb.needs.iter().chain(verb.unless.iter()) {
        if !provider.params.contains_key(name) {
            messages.push(format!(
                "{label}: {name:?} is not a provider param (needed by needs/unless)"
            ));
        }
    }
    for name in &verb.at_file {
        if !provider.params.contains_key(name) {
            messages.push(format!(
                "{label}: {name:?} is not a provider param (needed by at_file)"
            ));
        }
    }
    if !verb.needs.is_empty() && !verb.unless.is_empty() {
        let overlap = verb
            .needs
            .iter()
            .any(|n| verb.unless.iter().any(|u| u == n));
        if overlap {
            messages.push(format!("{label}: needs and unless share a param name"));
        }
    }
    if verb.oauth {
        return;
    }
    if let Some(url) = &verb.ask {
        validate_ask(&label, name, url, verb, messages);
        return;
    }
    if verb.keep && name != "create" {
        validate_kept(&label, name, verb, provider, messages);
        return;
    }
    let step_requires = verb.requires.as_ref().or(provider.requires.as_ref());
    match (&verb.run, &verb.read) {
        (Some(_), Some(_)) => messages.push(format!("{label}: use either run or read, not both")),
        (None, None) => messages.push(format!("{label}: needs run or read")),
        (Some(run), None) if run.is_empty() => messages.push(format!("{label}: run is empty")),
        (Some(_), None) if step_requires.is_none() => {
            messages.push(format!("{label}: run needs requires to name the CLI"))
        }
        _ => {}
    }
    if let Some(read) = &verb.read {
        if name != "get" {
            messages.push(format!("{label}: read only applies to get"));
        }
        if !verb.at_file.is_empty() {
            messages.push(format!("{label}: at_file only applies to run"));
        }
        validate_read(&label, read, messages);
    }
    if verb.keep && verb.parse.is_none() {
        messages.push(format!("{label}: keep needs parse"));
    }
    if verb.echo && (name != "create" || !verb.interactive) {
        messages.push(format!(
            "{label}: echo only applies to an interactive create"
        ));
    }
    if let Some(lookup) = &verb.lookup {
        if name != "create" || verb.parse.is_none() {
            messages.push(format!(
                "{label}: lookup only applies to a create with parse"
            ));
        }
        if lookup.run.is_empty() {
            messages.push(format!("{label}: lookup.run is empty"));
        }
        for pointer in [&lookup.items, &lookup.prefix, &lookup.id] {
            if !pointer.is_empty() && !pointer.starts_with('/') {
                messages.push(format!(
                    "{label}: lookup pointer {pointer:?} must start with /"
                ));
            }
        }
    }
    if let Some(version) = &verb.min_version {
        if parse_version(version).is_none() {
            messages.push(format!(
                "{label}: min_version {version:?} must look like 11.6.3"
            ));
        }
    }
    if let Some(id) = &verb.id {
        if name != "create" || !id.starts_with("json:") || !valid_parse(id) {
            messages.push(format!(
                "{label}: id {id:?} must be json:<pointer>, on create only"
            ));
        }
        if verb
            .parse
            .as_deref()
            .is_none_or(|p| !p.starts_with("json:"))
        {
            messages.push(format!("{label}: id needs parse = \"json:<pointer>\""));
        }
    }
    if let Some(parse) = &verb.parse {
        if !valid_parse(parse) {
            messages.push(format!(
                "{label}: parse {parse:?} must be text, jwt, json:<pointer> or scan:<prefix>"
            ));
        }
    }
    if !verb.fields.is_empty() {
        if name != "get" {
            messages.push(format!("{label}: fields only applies to get"));
        }
        if verb
            .parse
            .as_deref()
            .is_none_or(|p| !p.starts_with("json:"))
        {
            messages.push(format!("{label}: fields needs parse = \"json:<pointer>\""));
        }
        let primary = provider.env.first().map(String::as_str);
        for (env_name, parse) in &verb.fields {
            if !valid_env(env_name) {
                messages.push(format!(
                    "{label}: fields key {env_name:?} is not a valid environment variable name"
                ));
            } else if !provider.env.iter().any(|e| e == env_name) {
                messages.push(format!("{label}: fields key {env_name} is not in env"));
            } else if primary == Some(env_name.as_str()) {
                messages.push(format!(
                    "{label}: fields key {env_name} is the primary env; use parse for it"
                ));
            }
            if !valid_parse(parse) || !parse.starts_with("json:") {
                messages.push(format!(
                    "{label}: fields.{env_name} {parse:?} must be json:<pointer>"
                ));
            }
        }
    }
    if let Some(expiry) = &verb.expiry {
        let ok = expiry == "jwt" || (expiry.starts_with("json:") && valid_parse(expiry));
        if !ok {
            messages.push(format!(
                "{label}: expiry {expiry:?} must be jwt or json:<pointer>"
            ));
        }
    }
    if let Some(timeout) = &verb.timeout {
        if parse_duration(timeout).is_none() {
            messages.push(format!(
                "{label}: timeout {timeout:?} is not a duration such as 10s"
            ));
        }
    }
    let mut texts: Vec<&str> = verb.run.iter().flatten().map(String::as_str).collect();
    if let Some(read) = &verb.read {
        texts.extend(read.texts());
    }
    if let Some(parse) = &verb.parse {
        texts.push(parse);
    }
    for parse in verb.fields.values() {
        texts.push(parse);
    }
    if let Some(expiry) = &verb.expiry {
        if expiry.starts_with("json:") {
            texts.push(expiry);
        }
    }
    validate_templates(&label, texts, provider, messages);
}

fn validate_templates<'a>(
    label: &str,
    texts: impl IntoIterator<Item = &'a str>,
    provider: &Provider,
    messages: &mut Vec<String>,
) {
    for text in texts {
        match placeholders(text) {
            Ok(names) => {
                for var in names {
                    if !provider.params.contains_key(&var) && !TEMPLATE_VARS.contains(&var.as_str())
                    {
                        messages.push(format!("{label}: unknown placeholder {{{var}}}"));
                    }
                }
            }
            Err(e) => messages.push(format!("{label}: {e} in {text:?}")),
        }
    }
}

fn validate_login(login: &CliLogin, provider: &Provider, is_mcp: bool, messages: &mut Vec<String>) {
    if provider.requires.as_deref().is_none_or(str::is_empty)
        || provider.oauth.is_some()
        || is_mcp
        || provider.kind.as_deref() == Some("mcp")
    {
        messages.push(
            "kernel_login needs a CLI provider with requires and without an oauth block".into(),
        );
    }
    validate_templates(
        "kernel_login.args",
        login.args.iter().map(String::as_str),
        provider,
        messages,
    );
    if !login.remove_env.iter().all(|name| valid_env(name)) {
        messages.push("kernel_login.remove_env needs environment variable names".into());
    }
    let literal_url = |s: &str| {
        url::Url::parse(s).ok().filter(|u| {
            u.as_str() == s
                && u.has_host()
                && u.username().is_empty()
                && u.password().is_none()
                && !s.contains(['?', '#', '*', '{', '}', '@', '\\'])
        })
    };
    if literal_url(&login.authorize_prefix).is_none_or(|u| u.scheme() != "https") {
        messages.push("kernel_login.authorize_prefix needs a literal HTTPS URL including the slash after the host".into());
    }
    match (login.mode, login.redirect_uri.as_deref()) {
        (LoginMode::Device, Some(_)) => {
            messages.push("kernel_login.redirect_uri is not used in device mode".into())
        }
        (LoginMode::Redirect, uri)
            if uri.and_then(literal_url).is_none_or(|u| {
                !matches!(u.scheme(), "http" | "https")
                    || !u
                        .host_str()
                        .is_some_and(jerk_oauth::config::is_loopback_host)
            }) =>
        {
            messages.push("kernel_login.redirect_uri needs an exact loopback callback URL".into())
        }
        _ => {}
    }
    for (name, value) in [
        ("url_timeout", &login.url_timeout),
        ("timeout", &login.timeout),
    ] {
        if value.as_deref().is_some_and(|s| {
            parse_duration(s).is_none_or(|d| !(1..=3_600_000).contains(&d.as_millis()))
        }) {
            messages.push(format!(
                "kernel_login.{name} must be a duration between 1ms and 1h"
            ));
        }
    }
}

fn validate_ask(label: &str, name: &str, url: &str, verb: &Verb, messages: &mut Vec<String>) {
    if name != "create" || !verb.keep {
        messages.push(format!(
            "{label}: ask only applies to a create with keep = true"
        ));
    }
    let web = url::Url::parse(url).is_ok_and(|u| ["https", "http"].contains(&u.scheme()));
    if !web {
        messages.push(format!("{label}: ask {url:?} must be an http(s) URL"));
    }
    let fields = toml::Value::try_from(verb).unwrap_or(toml::Value::Table(toml::Table::new()));
    for field in fields.as_table().into_iter().flat_map(|t| t.keys()) {
        if !["ask", "keep", "needs", "unless"].contains(&field.as_str()) {
            messages.push(format!("{label}: ask cannot have {field}"));
        }
    }
}

fn validate_kept(
    label: &str,
    name: &str,
    verb: &Verb,
    provider: &Provider,
    messages: &mut Vec<String>,
) {
    if !["get", "drop"].contains(&name) {
        messages.push(format!(
            "{label}: keep = true only applies to get, create and drop"
        ));
    }
    let fields = toml::Value::try_from(verb).unwrap_or(toml::Value::Table(toml::Table::new()));
    for field in fields.as_table().into_iter().flat_map(|t| t.keys()) {
        if !["keep", "needs", "unless"].contains(&field.as_str()) {
            messages.push(format!("{label}: keep = true cannot have {field}"));
        }
    }
    let minted = provider
        .create
        .as_ref()
        .is_some_and(|chain| chain.iter().any(|v| v.keep));
    if !minted {
        messages.push(format!(
            "{label}: keep = true needs a create with keep = true"
        ));
    }
}

pub fn placeholders(text: &str) -> Result<Vec<String>, String> {
    let mut names = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'$' if bytes.get(i + 1) == Some(&b'{') => {
                let end = crate::source::closing(&text[i + 2..]).ok_or("an unclosed ${")?;
                i += end + 3;
            }
            b'{' => {
                let end = text[i..].find('}').ok_or("an unclosed {")?;
                let name = &text[i + 1..i + end];
                if name.is_empty() || !name.bytes().all(|b| b.is_ascii_lowercase() || b == b'_') {
                    return Err(format!("a bad placeholder {{{name}}}"));
                }
                names.push(name.to_string());
                i += end + 1;
            }
            b'}' => return Err("a stray }".to_string()),
            _ => i += 1,
        }
    }
    Ok(names)
}

pub fn valid_id(id: &str) -> bool {
    if let Some(rest) = id.strip_prefix("mcp:") {
        if let Some(url_part) = rest.strip_prefix("url:") {
            return url::Url::parse(url_part).is_ok();
        }
        return valid_mcp_name(rest);
    }
    let mut chars = id.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn valid_mcp_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

pub fn valid_env(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

pub fn valid_domain(domain: &str) -> bool {
    !domain.is_empty()
        && domain.len() <= 253
        && domain.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        })
}

pub fn valid_parse(parse: &str) -> bool {
    match parse {
        "text" | "jwt" => true,
        other => match other.strip_prefix("scan:") {
            Some(prefix) => !prefix.is_empty(),
            None => other
                .strip_prefix("json:")
                .is_some_and(|pointer| pointer.is_empty() || pointer.starts_with('/')),
        },
    }
}

pub fn parse_duration(text: &str) -> Option<std::time::Duration> {
    let split = text.find(|c: char| !c.is_ascii_digit())?;
    let (number, unit) = text.split_at(split);
    let n: u64 = number.parse().ok()?;
    let ms = match unit {
        "ms" => n,
        "s" => n.checked_mul(1000)?,
        "m" => n.checked_mul(60_000)?,
        "h" => n.checked_mul(3_600_000)?,
        "d" => n.checked_mul(86_400_000)?,
        _ => return None,
    };
    Some(std::time::Duration::from_millis(ms))
}

pub fn parse_version(text: &str) -> Option<(u64, u64, u64)> {
    text.split(|c: char| !c.is_ascii_digit() && c != '.')
        .filter_map(|word| {
            let mut parts = word.split('.');
            let major = parts.next()?.parse().ok()?;
            let minor = parts.next()?.parse().ok()?;
            let patch = parts.next()?.parse().ok()?;
            Some((major, minor, patch))
        })
        .next()
}
