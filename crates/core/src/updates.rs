use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

const FORMAT: u64 = 1;
const PURPOSE: &str = "nativium update 1\n";
const MANIFEST: &str = "update.json";
const STATE: &str = "state.json";
const LICENSES: &str = "licenses.json";
const FIELDS: [&str; 8] = [
    "app", "channel", "created", "critical", "files", "needs", "platform", "sequence",
];
const MAX_MANIFEST: usize = 4 << 20;
const MAX_FILE: u64 = 256 << 20;
const MAX_TOTAL: u64 = 1 << 30;
const MAX_SEQUENCE: u64 = (1 << 53) - 1;
const UNHEALTHY: u64 = 3;
const READER_LIMIT: Duration = Duration::from_secs(60);

static STORE: Mutex<()> = Mutex::new(());

#[derive(Debug, PartialEq)]
struct Refusal {
    name: &'static str,
    message: String,
}

impl Refusal {
    fn data(message: impl Into<String>) -> Self {
        Self {
            name: "DataError",
            message: message.into(),
        }
    }

    fn security(message: impl Into<String>) -> Self {
        Self {
            name: "SecurityError",
            message: message.into(),
        }
    }

    fn unsupported(message: impl Into<String>) -> Self {
        Self {
            name: "NotSupportedError",
            message: message.into(),
        }
    }
}

impl From<io::Error> for Refusal {
    fn from(error: io::Error) -> Self {
        Self {
            name: "UnknownError",
            message: format!("couldn't store the update: {error}"),
        }
    }
}

type Answer<T> = Result<T, Refusal>;

pub fn run(request: &str) -> String {
    let answer = serde_json::from_str(request)
        .map_err(|error| Refusal::data(error.to_string()))
        .and_then(|request: Value| Request::new(&request).answer());
    answer
        .unwrap_or_else(
            |refusal| json!({ "error": { "name": refusal.name, "message": refusal.message } }),
        )
        .to_string()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn sha256(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

fn is_hash(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

struct FileEntry {
    hash: String,
    size: u64,
}

struct Manifest {
    id: String,
    app: String,
    platform: String,
    channel: String,
    sequence: u64,
    created: String,
    needs: BTreeSet<String>,
    files: BTreeMap<String, FileEntry>,
}

fn is_inside(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['\\', '\0'])
        && !path.eq_ignore_ascii_case(MANIFEST)
        && path.split('/').all(|part| !matches!(part, "" | "." | ".."))
        && Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
}

fn strings<'a>(value: &'a Value, field: &str) -> Answer<Vec<&'a str>> {
    let wrong = || Refusal::data(format!("the update's {field} isn't a list of names"));
    value
        .as_array()
        .ok_or_else(wrong)?
        .iter()
        .map(|item| item.as_str().ok_or_else(wrong))
        .collect()
}

impl Manifest {
    fn parse(text: &str) -> Answer<Self> {
        if text.len() > MAX_MANIFEST {
            return Err(Refusal::data("the update's manifest is over 4 MiB"));
        }
        let fields: Map<String, Value> = serde_json::from_str(text)
            .map_err(|_| Refusal::data("the update's manifest isn't a JSON object"))?;
        if let Some(critical) = fields.get("critical") {
            for name in strings(critical, "critical")? {
                if !FIELDS.contains(&name) {
                    return Err(Refusal::unsupported(format!(
                        "the update uses {name}, which this build of the app doesn't know"
                    )));
                }
            }
        }
        let missing = |field: &str| Refusal::data(format!("the update's {field} is missing"));
        let word = |field: &str| {
            fields
                .get(field)
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| missing(field))
        };
        let sequence = fields
            .get("sequence")
            .and_then(Value::as_u64)
            .filter(|sequence| (1..=MAX_SEQUENCE).contains(sequence))
            .ok_or_else(|| missing("sequence"))?;
        let needs = fields.get("needs").ok_or_else(|| missing("needs"))?;
        let listed = fields
            .get("files")
            .and_then(Value::as_object)
            .ok_or_else(|| missing("files"))?;
        let mut files = BTreeMap::new();
        let mut total = 0u64;
        for (path, entry) in listed {
            if !is_inside(path) {
                return Err(Refusal::security(format!(
                    "the update names {path}, which is outside its folder"
                )));
            }
            let hash = entry["hash"].as_str().filter(|hash| is_hash(hash));
            let (Some(hash), Some(size)) = (hash, entry["size"].as_u64()) else {
                return Err(Refusal::data(format!(
                    "the update doesn't give the hash and size of {path}"
                )));
            };
            if size > MAX_FILE {
                return Err(Refusal::data(format!(
                    "the update's {path} is over 256 MiB"
                )));
            }
            total += size;
            if total > MAX_TOTAL {
                return Err(Refusal::data("the update is over 1 GiB"));
            }
            let hash = hash.to_owned();
            files.insert(path.clone(), FileEntry { hash, size });
        }
        Ok(Self {
            id: sha256(text.as_bytes()),
            app: word("app")?,
            platform: word("platform")?,
            channel: word("channel")?,
            sequence,
            created: word("created")?,
            needs: strings(needs, "needs")?
                .into_iter()
                .map(str::to_owned)
                .collect(),
            files,
        })
    }

    fn read(folder: &Path) -> Option<(Self, String)> {
        let text = fs::read_to_string(folder.join(MANIFEST)).ok()?;
        Some((Self::parse(&text).ok()?, text))
    }

    fn fits(&self, binary: &Self) -> Answer<()> {
        if self.app != binary.app {
            return Err(Refusal::security(format!(
                "the update is for {}, not {}",
                self.app, binary.app
            )));
        }
        if self.platform != binary.platform {
            return Err(Refusal::security(format!(
                "the update is for {}, not {}",
                self.platform, binary.platform
            )));
        }
        if self.channel != binary.channel {
            return Err(Refusal::security(format!(
                "the update is for the channel {}, not {}",
                self.channel, binary.channel
            )));
        }
        let missing: Vec<&str> = self
            .needs
            .difference(&binary.needs)
            .map(String::as_str)
            .collect();
        if missing.is_empty() {
            return Ok(());
        }
        let is_engine = |need: &&str| need.starts_with("engine:") || need.starts_with("bytecode:");
        Err(Refusal::unsupported(if missing.iter().any(is_engine) {
            "the update was built with another version of Nativium than this build of the app"
                .to_owned()
        } else {
            format!(
                "the update needs {}, which this build of the app doesn't have",
                missing.join(", ")
            )
        }))
    }

    fn version(&self) -> Value {
        json!({ "id": self.id, "created": self.created })
    }
}

#[derive(Clone, Debug, PartialEq)]
struct Installed {
    id: String,
    key: String,
}

impl Installed {
    fn parse(value: &Value) -> Option<Self> {
        Some(Self {
            id: value["id"].as_str().filter(|id| is_hash(id))?.to_owned(),
            key: value["key"].as_str()?.to_owned(),
        })
    }

    fn json(installed: Option<&Self>) -> Value {
        installed.map_or(
            Value::Null,
            |item| json!({ "id": item.id, "key": item.key }),
        )
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
struct State {
    active: Option<Installed>,
    previous: Option<Installed>,
    waiting: Option<Installed>,
    dropped: BTreeSet<String>,
    retired: BTreeSet<String>,
    floors: BTreeMap<String, (u64, String)>,
    is_drawn: bool,
    is_left: bool,
    unhealthy: u64,
}

impl State {
    fn load(root: &Path) -> io::Result<Self> {
        let bytes = match fs::read(root.join(STATE)) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            read => read?,
        };
        let value: Value = serde_json::from_slice(&bytes).unwrap_or_default();
        let set = |name: &str| {
            value[name]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        };
        Ok(Self {
            active: Installed::parse(&value["active"]),
            previous: Installed::parse(&value["previous"]),
            waiting: Installed::parse(&value["waiting"]),
            dropped: set("dropped"),
            retired: set("retired"),
            floors: value["floors"]
                .as_object()
                .into_iter()
                .flatten()
                .filter_map(|(channel, floor)| {
                    let key = floor["key"].as_str()?.to_owned();
                    Some((channel.clone(), (floor["sequence"].as_u64()?, key)))
                })
                .collect(),
            is_drawn: value["isDrawn"] == true,
            is_left: value["isLeft"] == true,
            unhealthy: value["unhealthy"].as_u64().unwrap_or(0),
        })
    }

    fn save(&self, root: &Path) -> io::Result<()> {
        let floors: Map<String, Value> = self
            .floors
            .iter()
            .map(|(channel, (sequence, key))| {
                (channel.clone(), json!({ "sequence": sequence, "key": key }))
            })
            .collect();
        let text = json!({
            "active": Installed::json(self.active.as_ref()),
            "previous": Installed::json(self.previous.as_ref()),
            "waiting": Installed::json(self.waiting.as_ref()),
            "dropped": self.dropped,
            "retired": self.retired,
            "floors": floors,
            "isDrawn": self.is_drawn,
            "isLeft": self.is_left,
            "unhealthy": self.unhealthy,
        })
        .to_string();
        fs::create_dir_all(root)?;
        let next = root.join(format!("{STATE}.next"));
        let mut file = File::create(&next)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        fs::rename(next, root.join(STATE))?;
        let _ = File::open(root).and_then(|folder| folder.sync_all());
        Ok(())
    }

    fn has_failed(&self) -> bool {
        let has_died = self.unhealthy > 0 && !self.is_drawn && !self.is_left;
        has_died || self.unhealthy >= UNHEALTHY
    }

    fn is_proven(&self) -> bool {
        self.is_drawn && self.unhealthy == 0
    }

    fn drop_active(&mut self) {
        if let Some(active) = self.active.take() {
            self.dropped.insert(active.id);
        }
        self.go_back();
    }

    fn go_back(&mut self) {
        self.active = self.previous.take();
        self.is_drawn = true;
        self.unhealthy = 0;
    }

    fn clean(&self, root: &Path, running: Option<&str>) {
        let kept: Vec<&str> = [&self.active, &self.previous, &self.waiting]
            .into_iter()
            .flatten()
            .map(|item| item.id.as_str())
            .chain(running)
            .chain([STATE])
            .collect();
        for entry in fs::read_dir(root).into_iter().flatten().flatten() {
            if kept.iter().any(|name| entry.file_name() == *name) {
                continue;
            }
            let path = entry.path();
            let _ = fs::remove_file(path.join(MANIFEST));
            let is_recent = fs::metadata(&path)
                .and_then(|data| data.modified())
                .is_ok_and(|time| time.elapsed().is_ok_and(|age| age < READER_LIMIT));
            if path.extension().is_none() && is_recent {
                continue;
            }
            let _ = fs::remove_dir_all(&path).or_else(|_| fs::remove_file(&path));
        }
    }
}

struct Request<'a> {
    fields: &'a Value,
    root: PathBuf,
}

impl<'a> Request<'a> {
    fn new(fields: &'a Value) -> Self {
        Self {
            fields,
            root: PathBuf::from(fields["root"].as_str().unwrap_or_default()),
        }
    }

    fn text(&self, field: &str) -> &'a str {
        self.fields[field].as_str().unwrap_or_default()
    }

    fn answer(&self) -> Answer<Value> {
        match self.text("op") {
            "launch" => self.launch(),
            "peek" => {
                let mut state = State::load(&self.root)?;
                if state.has_failed() {
                    state.drop_active();
                }
                Ok(json!({ "folder": self.folder(&self.chosen(&mut state)?) }))
            }
            "drawn" => self.change(|state| state.is_drawn = true),
            "left" => self.change(|state| state.is_left = true),
            "hidden" => self.change(|state| {
                state.unhealthy = state.unhealthy.saturating_sub(1);
                state.is_left = true;
            }),
            "shown" => self.change(|state| {
                state.unhealthy += 1;
                state.is_left = false;
            }),
            "settled" => self.change(|state| {
                if state.is_drawn {
                    state.unhealthy = 0;
                }
            }),
            "versions" => self.versions(),
            "open" => self.open(),
            "accept" => self.accept(),
            "holds" => Ok(json!({ "isHeld": self.holds() })),
            "finish" => self.finish(),
            "discard" => {
                let _ = fs::remove_dir_all(self.partial(&sha256(self.text("manifest").as_bytes())));
                Ok(Value::Null)
            }
            op => Err(Refusal::data(format!("unknown operation {op}"))),
        }
    }

    fn partial(&self, id: &str) -> PathBuf {
        self.root.join(format!("{id}.partial"))
    }

    fn running(&self) -> Option<&str> {
        Path::new(self.text("running")).file_name()?.to_str()
    }

    fn binary(&self) -> Answer<Manifest> {
        Manifest::parse(self.text("embedded"))
    }

    fn keys(&self) -> Vec<String> {
        self.fields["keys"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(|key| sha256(key.as_bytes()))
            .collect()
    }

    fn change(&self, body: impl Fn(&mut State)) -> Answer<Value> {
        let _lock = STORE.lock().unwrap_or_else(PoisonError::into_inner);
        let before = State::load(&self.root)?;
        let mut state = before.clone();
        if state.active.is_some() {
            body(&mut state);
        }
        if state != before {
            state.save(&self.root)?;
        }
        Ok(Value::Null)
    }

    fn folder(&self, chosen: &Option<Installed>) -> Value {
        chosen.as_ref().map_or(Value::Null, |item| {
            json!(self.root.join(&item.id).to_string_lossy())
        })
    }

    fn chosen(&self, state: &mut State) -> Answer<Option<Installed>> {
        let binary = self.binary()?;
        let keys = self.keys();
        while let Some(active) = &state.active {
            let is_usable = keys.contains(&active.key) && !state.retired.contains(&active.key);
            let fits = Manifest::read(&self.root.join(&active.id)).is_some_and(|(manifest, _)| {
                manifest.id == active.id
                    && manifest.sequence > binary.sequence
                    && manifest.fits(&binary).is_ok()
            });
            if is_usable && fits {
                break;
            }
            state.go_back();
        }
        Ok(state.active.clone())
    }

    fn launch(&self) -> Answer<Value> {
        let _lock = STORE.lock().unwrap_or_else(PoisonError::into_inner);
        let before = State::load(&self.root)?;
        let mut state = before.clone();
        if state.has_failed() {
            state.drop_active();
        }
        let mut unsaved = state.clone();
        if let Some(waiting) = state.waiting.take() {
            state.previous = state.active.replace(waiting);
            state.is_drawn = false;
            state.unhealthy = 0;
        }
        state.is_left = false;
        let mut chosen = self.chosen(&mut state)?;
        if chosen.is_some() {
            state.unhealthy += 1;
        }
        if state != before && state.save(&self.root).is_err() {
            chosen = self.chosen(&mut unsaved)?.filter(|_| unsaved.is_proven());
            state = before;
        }
        state.clean(&self.root, None);
        Ok(json!({ "folder": self.folder(&chosen) }))
    }

    fn versions(&self) -> Answer<Value> {
        let state = State::load(&self.root).unwrap_or_default();
        let read = |id: &str| Manifest::read(&self.root.join(id)).map(|(item, _)| item.version());
        let active = match self.fields["running"].as_str() {
            Some(folder) => Manifest::read(Path::new(folder)).map(|(item, _)| item.version()),
            None => Some(self.binary()?.version()),
        };
        let waiting = state.waiting.and_then(|item| read(&item.id));
        Ok(json!({ "active": active, "waiting": waiting }))
    }

    fn open(&self) -> Answer<Value> {
        let wrong = || Refusal::data("the update server didn't answer with an update's manifest");
        let envelope: Value = serde_json::from_str(self.text("envelope")).map_err(|_| wrong())?;
        let format = envelope["format"].as_u64().ok_or_else(wrong)?;
        if format != FORMAT {
            return Err(Refusal::unsupported(format!(
                "the update has format {format}, which this build of the app doesn't know"
            )));
        }
        let manifest = envelope["manifest"].as_str().ok_or_else(wrong)?;
        let signature = envelope["signature"].as_str().ok_or_else(wrong)?;
        Ok(json!({
            "manifest": manifest,
            "signed": format!("{PURPOSE}{manifest}"),
            "signature": signature,
        }))
    }

    fn signer(&self, state: &State) -> Answer<(usize, String)> {
        let keys = self.keys();
        let index = self.fields["key"].as_u64().map(|index| index as usize);
        let Some((index, key)) = index.and_then(|index| Some((index, keys.get(index)?))) else {
            return Err(Refusal::security(
                "the update's signature doesn't match a key in updates.publicKeys",
            ));
        };
        if state.retired.contains(key) {
            return Err(Refusal::security(
                "the update is signed with a key that a later one replaced",
            ));
        }
        Ok((index, key.clone()))
    }

    fn is_news(&self, manifest: &Manifest, state: &State, signer: usize) -> Answer<bool> {
        let binary = self.binary()?;
        manifest.fits(&binary)?;
        if manifest.sequence <= binary.sequence || state.dropped.contains(&manifest.id) {
            return Ok(false);
        }
        let Some((floor, key)) = state.floors.get(&manifest.channel) else {
            return Ok(true);
        };
        let holds = !state.retired.contains(key)
            && self.keys().iter().skip(signer).any(|listed| listed == key);
        Ok(!holds || manifest.sequence > *floor)
    }

    fn accept(&self) -> Answer<Value> {
        let state = State::load(&self.root)?;
        let (signer, _) = self.signer(&state)?;
        let manifest = Manifest::parse(self.text("manifest"))?;
        if !self.is_news(&manifest, &state, signer)? {
            return Ok(Value::Null);
        }
        let partial = self.partial(&manifest.id);
        let _ = fs::remove_dir_all(&partial);
        fs::create_dir_all(&partial)?;
        let by_hash = |manifest: Manifest| -> BTreeMap<String, String> {
            let files = manifest.files.into_iter();
            files.map(|(path, file)| (file.hash, path)).collect()
        };
        let installed = state.active.and_then(|active| {
            let folder = self.root.join(active.id);
            Some((by_hash(Manifest::read(&folder)?.0), folder))
        });
        let embedded = by_hash(self.binary()?);
        let mut wanted = Vec::new();
        for (path, file) in &manifest.files {
            let target = partial.join(path);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)?;
            }
            let is_copied = installed.as_ref().is_some_and(|(paths, folder)| {
                paths.get(&file.hash).is_some_and(|source| {
                    fs::copy(folder.join(source), &target).is_ok()
                        && check(&target, path, file).is_ok()
                })
            });
            if !is_copied {
                wanted.push(json!({
                    "path": target.to_string_lossy(),
                    "hash": file.hash,
                    "size": file.size,
                    "embedded": embedded.get(&file.hash),
                }));
            }
        }
        Ok(json!({ "files": wanted }))
    }

    fn holds(&self) -> bool {
        let path = self.text("path");
        let expected = FileEntry {
            hash: self.text("hash").to_owned(),
            size: self.fields["size"].as_u64().unwrap_or(0),
        };
        check(Path::new(path), path, &expected).is_ok()
    }

    fn keep_notices(&self, file: &Path) -> Answer<()> {
        let parse = |text: &[u8]| serde_json::from_slice::<Vec<Value>>(text).ok();
        let own = fs::read(file).ok().and_then(|text| parse(&text));
        if let (Some(mut all), Some(own)) = (parse(self.text("licenses").as_bytes()), own) {
            let added: Vec<Value> = own.into_iter().filter(|item| !all.contains(item)).collect();
            all.extend(added);
            fs::write(file, json!(all).to_string())?;
        }
        Ok(())
    }

    fn finish(&self) -> Answer<Value> {
        let text = self.text("manifest");
        let manifest = Manifest::parse(text)?;
        let partial = self.partial(&manifest.id);
        for (path, file) in &manifest.files {
            check(&partial.join(path), path, file)?;
        }
        let _lock = STORE.lock().unwrap_or_else(PoisonError::into_inner);
        let mut state = State::load(&self.root)?;
        let (signer, key) = self.signer(&state)?;
        if !self.is_news(&manifest, &state, signer)? {
            return Ok(Value::Null);
        }
        self.keep_notices(&partial.join(LICENSES))?;
        let mut written = File::create(partial.join(MANIFEST))?;
        written.write_all(text.as_bytes())?;
        written.sync_all()?;
        let folder = self.root.join(&manifest.id);
        let _ = fs::remove_file(folder.join(MANIFEST));
        let _ = fs::remove_dir_all(&folder);
        fs::rename(&partial, &folder)?;
        state.retired.extend(self.keys().into_iter().take(signer));
        state
            .floors
            .insert(manifest.channel.clone(), (manifest.sequence, key.clone()));
        state.waiting = Some(Installed {
            id: manifest.id.clone(),
            key,
        });
        state.save(&self.root)?;
        state.clean(&self.root, self.running());
        Ok(manifest.version())
    }
}

fn check(target: &Path, path: &str, expected: &FileEntry) -> Answer<()> {
    let mut file = File::open(target)?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0; 1 << 16];
    let mut size = 0;
    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        size += count as u64;
        digest.update(&buffer[..count]);
    }
    if size != expected.size || hex(&digest.finalize()) != expected.hash {
        return Err(Refusal::security(format!(
            "the update's {path} doesn't match its size and hash"
        )));
    }
    Ok(file.sync_all()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::SystemTime;

    const KEYS: [&str; 2] = ["first key", "second key"];
    static COUNT: AtomicU32 = AtomicU32::new(0);

    struct Phone {
        root: PathBuf,
        binary: Value,
        keys: Vec<&'static str>,
    }

    impl Drop for Phone {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn manifest(sequence: u64, files: &[(&str, &str)]) -> Value {
        let files: Map<String, Value> = files
            .iter()
            .map(|(path, text)| {
                let entry = json!({ "hash": sha256(text.as_bytes()), "size": text.len() });
                (path.to_string(), entry)
            })
            .collect();
        json!({
            "app": "com.example.todos",
            "platform": "ios",
            "channel": "production",
            "sequence": sequence,
            "created": "2026-12-25T00:00:00.000Z",
            "needs": ["engine:1", "bytecode:98", "family:webrtc"],
            "files": files,
        })
    }

    fn update(sequence: u64) -> Value {
        manifest(sequence, &[("main.hbc", &format!("code {sequence}"))])
    }

    fn id(manifest: &Value) -> String {
        sha256(manifest.to_string().as_bytes())
    }

    impl Phone {
        fn new() -> Self {
            let name = format!(
                "sn-updates-{}-{}",
                std::process::id(),
                COUNT.fetch_add(1, Ordering::Relaxed)
            );
            Self {
                root: std::env::temp_dir().join(name),
                binary: update(10),
                keys: KEYS.to_vec(),
            }
        }

        fn ask(&self, op: &str, more: Value) -> Value {
            let mut request = json!({
                "op": op,
                "root": self.root.to_string_lossy(),
                "embedded": self.binary.to_string(),
                "keys": self.keys,
            });
            for (name, value) in more.as_object().unwrap() {
                request[name] = value.clone();
            }
            serde_json::from_str(&run(&request.to_string())).unwrap()
        }

        fn accept(&self, update: &Value, key: usize) -> Value {
            self.ask(
                "accept",
                json!({ "manifest": update.to_string(), "key": key }),
            )
        }

        fn install(&self, update: &Value, key: usize) -> Value {
            let plan = self.accept(update, key);
            if plan["error"].is_object() || plan.is_null() {
                return plan;
            }
            for file in plan["files"].as_array().unwrap() {
                let sequence = &update["sequence"];
                fs::write(file["path"].as_str().unwrap(), format!("code {sequence}")).unwrap();
            }
            self.ask(
                "finish",
                json!({ "manifest": update.to_string(), "key": key }),
            )
        }

        fn partial(&self, update: &Value) -> PathBuf {
            self.root.join(format!("{}.partial", id(update)))
        }

        fn launch(&self) -> Option<String> {
            let folder = self.ask("launch", json!({}))["folder"].clone();
            let folder = PathBuf::from(folder.as_str()?);
            assert!(folder.join("main.hbc").exists());
            Some(folder.file_name()?.to_string_lossy().into_owned())
        }

        fn peek(&self) -> Option<PathBuf> {
            let folder = self.ask("peek", json!({}))["folder"].clone();
            folder.as_str().map(PathBuf::from)
        }

        fn live(&self) {
            self.ask("drawn", json!({}));
            self.ask("settled", json!({}));
        }

        fn run(&self, update: &Value, key: usize) {
            assert_eq!(self.install(update, key)["id"], id(update));
            assert_eq!(self.launch(), Some(id(update)));
            self.live();
        }
    }

    fn error(answer: &Value) -> &str {
        answer["error"]["name"].as_str().unwrap_or("none")
    }

    #[test]
    fn an_update_takes_over_on_the_next_launch() {
        let phone = Phone::new();
        assert_eq!(phone.launch(), None);
        let next = update(11);
        assert_eq!(phone.install(&next, 0)["id"], id(&next));
        let versions = phone.ask("versions", json!({}));
        assert_eq!(versions["active"]["id"], id(&phone.binary));
        assert_eq!(versions["waiting"]["id"], id(&next));
        assert_eq!(phone.launch(), Some(id(&next)));
        assert_eq!(phone.accept(&next, 0), Value::Null);
    }

    #[test]
    fn an_older_update_is_not_news() {
        let phone = Phone::new();
        assert_eq!(phone.accept(&update(9), 0), Value::Null);
        assert_eq!(phone.accept(&update(10), 0), Value::Null);
        phone.run(&update(20), 0);
        assert_eq!(phone.accept(&update(15), 0), Value::Null);
        assert_eq!(phone.accept(&update(20), 0), Value::Null);
        assert_eq!(phone.launch(), Some(id(&update(20))));
        assert!(phone.accept(&update(21), 0)["files"].is_array());
    }

    #[test]
    fn an_update_that_does_not_fit_the_binary_is_refused() {
        let phone = Phone::new();
        let refused = |field: &str, value: Value| {
            let mut next = update(11);
            next[field] = value;
            phone.accept(&next, 0)
        };
        assert_eq!(
            error(&refused("app", json!("com.example.other"))),
            "SecurityError"
        );
        assert_eq!(
            error(&refused("platform", json!("android"))),
            "SecurityError"
        );
        assert_eq!(error(&refused("channel", json!("beta"))), "SecurityError");
        let extra = refused(
            "needs",
            json!(["engine:1", "family:webrtc", "family:media"]),
        );
        assert_eq!(error(&extra), "NotSupportedError");
        assert!(
            extra["error"]["message"]
                .as_str()
                .unwrap()
                .contains("family:media")
        );
        for need in ["engine:2", "bytecode:99", "gravity:1"] {
            assert_eq!(error(&refused("needs", json!([need]))), "NotSupportedError");
        }
        assert!(refused("needs", json!(["engine:1"]))["files"].is_array());
        assert_eq!(phone.launch(), None);
    }

    #[test]
    fn only_a_critical_field_has_to_be_known() {
        let phone = Phone::new();
        let mut next = update(11);
        next["patches"] = json!(1);
        assert!(phone.accept(&next, 0)["files"].is_array());
        next["critical"] = json!(["files"]);
        assert!(phone.accept(&next, 0)["files"].is_array());
        next["critical"] = json!(["files", "patches"]);
        assert_eq!(error(&phone.accept(&next, 0)), "NotSupportedError");
        next["critical"] = json!("patches");
        assert_eq!(error(&phone.accept(&next, 0)), "DataError");
    }

    #[test]
    fn a_path_cannot_leave_the_folder() {
        let phone = Phone::new();
        for path in [
            "../a",
            "/a",
            "a/../../b",
            "a//b",
            "./a",
            "",
            "a\\b",
            "Update.json",
            "a/.",
        ] {
            let next = manifest(11, &[(path, "code 11")]);
            assert_eq!(error(&phone.accept(&next, 0)), "SecurityError", "{path}");
        }
        assert!(!phone.root.exists());
    }

    #[test]
    fn sizes_have_limits_and_every_file_is_checked() {
        let phone = Phone::new();
        let mut large = update(11);
        large["files"]["main.hbc"]["size"] = json!(MAX_FILE + 1);
        assert_eq!(error(&phone.accept(&large, 0)), "DataError");
        for name in ["a", "b", "c", "d"] {
            large["files"][name] = json!({ "hash": sha256(b""), "size": MAX_FILE });
        }
        large["files"]["main.hbc"]["size"] = json!(1);
        assert_eq!(error(&phone.accept(&large, 0)), "DataError");
        let next = update(11);
        for wrong in ["code 12", "code 11 and more", ""] {
            let plan = phone.accept(&next, 0);
            fs::write(plan["files"][0]["path"].as_str().unwrap(), wrong).unwrap();
            let finished = phone.ask("finish", json!({ "manifest": next.to_string(), "key": 0 }));
            assert_eq!(error(&finished), "SecurityError");
            assert_eq!(phone.launch(), None);
            assert_eq!(
                phone.ask("holds", plan["files"][0].clone())["isHeld"],
                false
            );
        }
        let plan = phone.accept(&next, 0);
        fs::write(plan["files"][0]["path"].as_str().unwrap(), "code 11").unwrap();
        assert_eq!(phone.ask("holds", plan["files"][0].clone())["isHeld"], true);
    }

    #[test]
    fn unchanged_files_come_from_the_phone() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        let mut next = manifest(12, &[("moved.hbc", "code 11"), ("old.hbc", "code 10")]);
        next["files"]["new.hbc"] = json!({ "hash": sha256(b"code 12"), "size": 7 });
        let plan = phone.accept(&next, 0);
        let files = plan["files"].as_array().unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(files[0]["embedded"], Value::Null);
        assert_eq!(files[1]["embedded"], "main.hbc");
    }

    #[test]
    fn a_later_key_retires_the_first_and_its_sequence() {
        let mut phone = Phone::new();
        phone.run(&update(9_000_000), 0);
        assert_eq!(error(&phone.accept(&update(12), 2)), "SecurityError");
        phone.run(&update(12), 1);
        assert_eq!(error(&phone.accept(&update(9_000_001), 0)), "SecurityError");
        assert_eq!(phone.accept(&update(11), 1), Value::Null);
        phone.keys = vec![KEYS[1], KEYS[0]];
        assert_eq!(error(&phone.accept(&update(9_000_001), 1)), "SecurityError");
        assert_eq!(phone.launch(), Some(id(&update(12))));
    }

    #[test]
    fn a_retired_key_leaves_nothing_to_go_back_to() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        assert_eq!(phone.install(&update(12), 1)["id"], id(&update(12)));
        assert_eq!(phone.launch(), Some(id(&update(12))));
        assert_eq!(phone.launch(), None);
    }

    #[test]
    fn a_store_build_without_a_key_drops_what_it_signed() {
        let mut phone = Phone::new();
        phone.run(&update(9_000_000), 0);
        phone.keys = vec![KEYS[1]];
        phone.binary = update(20);
        assert_eq!(phone.launch(), None);
        phone.run(&update(21), 0);
    }

    #[test]
    fn a_store_build_replaces_older_updates_and_keeps_newer_ones() {
        let mut phone = Phone::new();
        phone.run(&update(20), 0);
        phone.binary = update(15);
        assert_eq!(phone.launch(), Some(id(&update(20))));
        phone.live();
        phone.binary = update(21);
        assert_eq!(phone.launch(), None);
        assert_eq!(phone.accept(&update(20), 0), Value::Null);
    }

    #[test]
    fn an_update_that_never_draws_is_dropped_on_the_next_launch() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        phone.install(&update(12), 0);
        assert_eq!(phone.launch(), Some(id(&update(12))));
        phone.ask("settled", json!({}));
        assert_eq!(phone.launch(), Some(id(&update(11))));
        assert_eq!(phone.accept(&update(12), 0), Value::Null);
        assert!(phone.accept(&update(13), 0)["files"].is_array());
    }

    #[test]
    fn three_unhealthy_launches_in_a_row_go_back_at_any_age() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        phone.run(&update(12), 0);
        for _ in 0..2 {
            assert_eq!(phone.launch(), Some(id(&update(12))));
        }
        phone.live();
        for expected in [
            Some(12),
            Some(12),
            Some(12),
            Some(11),
            Some(11),
            Some(11),
            None,
        ] {
            assert_eq!(
                phone.launch(),
                expected.map(|sequence| id(&update(sequence)))
            );
            phone.ask("drawn", json!({}));
        }
        assert_eq!(phone.accept(&update(12), 0), Value::Null);
    }

    #[test]
    fn a_launch_in_the_background_is_not_counted() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        for _ in 0..5 {
            phone.launch();
            phone.ask("hidden", json!({}));
        }
        assert_eq!(phone.launch(), Some(id(&update(11))));
        assert!(phone.peek().unwrap().ends_with(id(&update(11))));
    }

    #[test]
    fn a_launch_in_the_background_counts_once_the_app_is_shown() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        for _ in 0..3 {
            assert_eq!(phone.launch(), Some(id(&update(11))));
            phone.ask("hidden", json!({}));
            phone.ask("shown", json!({}));
        }
        assert_eq!(phone.launch(), None);
    }

    #[test]
    fn leaving_before_the_first_frame_is_not_a_crash_but_three_times_in_a_row_is() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        phone.install(&update(12), 0);
        for _ in 0..2 {
            assert_eq!(phone.launch(), Some(id(&update(12))));
            phone.ask("left", json!({}));
        }
        assert_eq!(phone.launch(), Some(id(&update(12))));
        phone.live();
        for _ in 0..3 {
            assert_eq!(phone.launch(), Some(id(&update(12))));
            phone.ask("left", json!({}));
        }
        assert_eq!(phone.launch(), Some(id(&update(11))));
    }

    #[test]
    fn a_crash_after_a_launch_that_was_left_still_goes_back() {
        let phone = Phone::new();
        phone.install(&update(11), 0);
        assert_eq!(phone.launch(), Some(id(&update(11))));
        phone.ask("left", json!({}));
        assert_eq!(phone.launch(), Some(id(&update(11))));
        assert_eq!(phone.launch(), None);
    }

    fn names(phone: &Phone) -> BTreeSet<String> {
        fs::read_dir(&phone.root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect()
    }

    fn wait_for_readers(phone: &Phone) {
        let past = SystemTime::now() - READER_LIMIT;
        for entry in fs::read_dir(&phone.root).unwrap() {
            let file = File::open(entry.unwrap().path()).unwrap();
            file.set_modified(past).unwrap();
        }
    }

    fn folders(updates: &[u64]) -> BTreeSet<String> {
        updates
            .iter()
            .map(|sequence| id(&update(*sequence)))
            .chain([STATE.to_owned()])
            .collect()
    }

    #[cfg(unix)]
    #[test]
    fn an_update_starts_only_when_its_launch_could_be_counted() {
        use std::os::unix::fs::PermissionsExt;
        let phone = Phone::new();
        let can_save = |mode| {
            fs::set_permissions(&phone.root, fs::Permissions::from_mode(mode)).unwrap();
        };
        phone.install(&update(11), 0);
        can_save(0o500);
        assert_eq!(phone.launch(), None);
        can_save(0o700);
        assert_eq!(phone.launch(), Some(id(&update(11))));
        phone.live();
        phone.install(&update(12), 0);
        can_save(0o500);
        for _ in 0..5 {
            assert_eq!(phone.launch(), Some(id(&update(11))));
        }
        can_save(0o700);
        assert_eq!(phone.launch(), Some(id(&update(12))));
        phone.ask("drawn", json!({}));
        can_save(0o500);
        assert_eq!(phone.launch(), None);
        can_save(0o700);
        assert_eq!(names(&phone), folders(&[11, 12]));
    }

    #[test]
    fn a_launch_that_could_not_be_saved_cleans_by_the_old_state() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        phone.run(&update(12), 0);
        phone.install(&update(13), 0);
        fs::create_dir(phone.root.join("state.json.next")).unwrap();
        assert_eq!(phone.launch(), Some(id(&update(12))));
        assert_eq!(names(&phone), folders(&[11, 12, 13]));
        assert_eq!(phone.launch(), Some(id(&update(13))));
    }

    #[cfg(unix)]
    #[test]
    fn a_state_that_cannot_be_read_keeps_every_update() {
        use std::os::unix::fs::PermissionsExt;
        let phone = Phone::new();
        phone.run(&update(11), 0);
        phone.run(&update(12), 0);
        phone.install(&update(13), 0);
        let file = phone.root.join(STATE);
        let state = fs::read(&file).unwrap();
        let can_read = |mode| {
            fs::set_permissions(&file, fs::Permissions::from_mode(mode)).unwrap();
        };
        can_read(0);
        assert_eq!(phone.launch(), None);
        for op in ["peek", "drawn", "settled", "left", "hidden", "shown"] {
            assert_eq!(phone.ask(op, json!({}))["folder"], Value::Null);
        }
        assert_eq!(error(&phone.accept(&update(14), 0)), "UnknownError");
        assert_eq!(names(&phone), folders(&[11, 12, 13]));
        can_read(0o600);
        assert_eq!(fs::read(&file).unwrap(), state);
        assert_eq!(phone.launch(), Some(id(&update(13))));
    }

    #[test]
    fn a_launch_in_the_background_keeps_that_the_last_one_was_left() {
        let phone = Phone::new();
        phone.install(&update(11), 0);
        assert_eq!(phone.launch(), Some(id(&update(11))));
        phone.ask("left", json!({}));
        assert_eq!(phone.launch(), Some(id(&update(11))));
        phone.ask("hidden", json!({}));
        assert_eq!(phone.launch(), Some(id(&update(11))));
        phone.ask("hidden", json!({}));
        phone.ask("shown", json!({}));
        assert_eq!(phone.launch(), None);
    }

    #[test]
    fn a_deleted_update_stays_for_who_is_reading_it() {
        let phone = Phone::new();
        phone.install(&update(11), 0);
        assert_eq!(phone.launch(), Some(id(&update(11))));
        phone.ask("drawn", json!({}));
        let picked = phone.peek().unwrap();
        for _ in 0..2 {
            assert_eq!(phone.launch(), Some(id(&update(11))));
        }
        assert_eq!(phone.launch(), None);
        assert_eq!(phone.launch(), None);
        assert!(picked.join("main.hbc").exists());
        assert!(!picked.join(MANIFEST).exists());
        wait_for_readers(&phone);
        assert_eq!(phone.launch(), None);
        assert!(!picked.exists());
    }

    #[test]
    fn a_reader_never_gets_an_update_that_the_next_launch_drops() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        phone.install(&update(12), 0);
        assert_eq!(phone.launch(), Some(id(&update(12))));
        let state = State::load(&phone.root).unwrap();
        assert!(phone.peek().unwrap().ends_with(id(&update(11))));
        assert_eq!(State::load(&phone.root).unwrap(), state);
        phone.ask("drawn", json!({}));
        assert!(phone.peek().unwrap().ends_with(id(&update(12))));
        for _ in 0..2 {
            assert_eq!(phone.launch(), Some(id(&update(12))));
        }
        assert!(phone.peek().unwrap().ends_with(id(&update(11))));
        assert_eq!(phone.launch(), Some(id(&update(11))));
    }

    #[test]
    fn an_install_cleans_old_folders_but_never_the_one_that_runs() {
        let phone = Phone::new();
        for sequence in [11, 12, 13] {
            phone.run(&update(sequence), 0);
        }
        wait_for_readers(&phone);
        assert_eq!(phone.launch(), Some(id(&update(13))));
        assert_eq!(names(&phone), folders(&[12, 13]));
        let next = update(14);
        for file in phone.accept(&next, 0)["files"].as_array().unwrap() {
            fs::write(file["path"].as_str().unwrap(), "code 14").unwrap();
        }
        let mut state = State::load(&phone.root).unwrap();
        state.previous = None;
        state.save(&phone.root).unwrap();
        let running = phone.root.join(id(&update(12)));
        phone.ask(
            "finish",
            json!({ "manifest": next.to_string(), "key": 0, "running": running }),
        );
        assert_eq!(names(&phone), folders(&[12, 13, 14]));
    }

    #[test]
    fn the_state_is_replaced_whole() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        let before = fs::read_to_string(phone.root.join(STATE)).unwrap();
        let mut held = File::open(phone.root.join(STATE)).unwrap();
        phone.launch();
        let mut text = String::new();
        held.read_to_string(&mut text).unwrap();
        assert_eq!(text, before);
        assert_ne!(fs::read_to_string(phone.root.join(STATE)).unwrap(), before);
    }

    #[test]
    fn a_reader_whose_update_is_deleted_goes_back() {
        let phone = Phone::new();
        phone.run(&update(11), 0);
        phone.run(&update(12), 0);
        let state = fs::read(phone.root.join(STATE)).unwrap();
        let peek = || {
            fs::write(phone.root.join(STATE), &state).unwrap();
            phone.ask("peek", json!({}))["folder"].clone()
        };
        let folder = |sequence| phone.root.join(id(&update(sequence)));
        assert_eq!(peek(), json!(folder(12).to_string_lossy()));
        fs::remove_dir_all(folder(12)).unwrap();
        assert_eq!(peek(), json!(folder(11).to_string_lossy()));
        fs::remove_dir_all(folder(11)).unwrap();
        assert_eq!(peek(), Value::Null);
    }

    #[cfg(unix)]
    #[test]
    fn a_half_deleted_update_is_not_read() {
        use std::os::unix::fs::PermissionsExt;
        let phone = Phone::new();
        let next = manifest(
            11,
            &[("first/chunk.hbc", "code 11"), ("main.hbc", "code 11")],
        );
        phone.run(&next, 0);
        let folder = phone.root.join(id(&next));
        fs::create_dir(folder.join("last")).unwrap();
        fs::write(folder.join("last/chunk.hbc"), "code 11").unwrap();
        let lock = |mode| {
            for part in ["first", "last"] {
                fs::set_permissions(folder.join(part), fs::Permissions::from_mode(mode)).unwrap();
            }
        };
        lock(0o500);
        State::default().clean(&phone.root, None);
        assert!(folder.join("first/chunk.hbc").exists());
        assert_eq!(phone.ask("peek", json!({}))["folder"], Value::Null);
        lock(0o700);
    }

    #[cfg(unix)]
    #[test]
    fn a_replacement_that_stops_halfway_leaves_nothing_to_start() {
        use std::os::unix::fs::PermissionsExt;
        let phone = Phone::new();
        let next = manifest(
            11,
            &[("first/chunk.hbc", "code 11"), ("main.hbc", "code 11")],
        );
        phone.run(&next, 0);
        let folder = phone.root.join(id(&next));
        fs::create_dir(folder.join("last")).unwrap();
        fs::write(folder.join("last/chunk.hbc"), "code 11").unwrap();
        let lock = |mode| {
            for part in ["first", "last"] {
                fs::set_permissions(folder.join(part), fs::Permissions::from_mode(mode)).unwrap();
            }
        };
        lock(0o500);
        assert_eq!(error(&phone.install(&next, 1)), "UnknownError");
        assert!(folder.join("first/chunk.hbc").exists());
        assert_eq!(phone.ask("peek", json!({}))["folder"], Value::Null);
        assert_eq!(phone.launch(), None);
        lock(0o700);
        phone.run(&next, 1);
    }

    #[test]
    fn a_failed_download_leaves_nothing_behind() {
        let phone = Phone::new();
        let next = update(11);
        let partial = format!("{}.partial", id(&next));
        assert!(phone.accept(&next, 0)["files"].is_array());
        assert!(names(&phone).contains(&partial));
        phone.ask("discard", json!({ "manifest": next.to_string() }));
        assert!(names(&phone).is_empty());
        phone.accept(&next, 0);
        assert_eq!(phone.launch(), None);
        assert!(names(&phone).is_empty());
    }

    #[test]
    fn a_damaged_file_is_downloaded_again() {
        let phone = Phone::new();
        let next = |sequence| manifest(sequence, &[("main.hbc", "code 11")]);
        phone.run(&next(11), 0);
        let damaged = phone.root.join(id(&next(11))).join("main.hbc");
        assert!(
            phone.accept(&next(12), 0)["files"]
                .as_array()
                .unwrap()
                .is_empty()
        );
        fs::write(damaged, "code 1?").unwrap();
        assert_eq!(
            phone.accept(&next(12), 0)["files"][0]["hash"],
            sha256(b"code 11")
        );
    }

    #[test]
    fn a_signature_by_no_known_key_is_refused_at_every_step() {
        let phone = Phone::new();
        let next = update(11);
        phone.accept(&next, 0);
        fs::write(phone.partial(&next).join("main.hbc"), "code 11").unwrap();
        for key in [json!(-1), json!(2), json!("0"), Value::Null] {
            for op in ["finish", "accept"] {
                let answer = phone.ask(op, json!({ "manifest": next.to_string(), "key": key }));
                assert_eq!(error(&answer), "SecurityError", "{op} {key}");
            }
        }
        assert_eq!(phone.launch(), None);
    }

    #[test]
    fn a_download_that_a_newer_one_overtook_is_not_installed() {
        let phone = Phone::new();
        let slow = update(11);
        phone.accept(&slow, 0);
        fs::write(phone.partial(&slow).join("main.hbc"), "code 11").unwrap();
        let mut state = State::load(&phone.root).unwrap();
        let key = sha256(KEYS[0].as_bytes());
        state.floors.insert("production".into(), (12, key));
        state.save(&phone.root).unwrap();
        let finished = phone.ask("finish", json!({ "manifest": slow.to_string(), "key": 0 }));
        assert_eq!(finished, Value::Null);
        assert_eq!(phone.launch(), None);
    }

    #[test]
    fn an_update_keeps_the_notices_of_the_binary() {
        let phone = Phone::new();
        let license = |name: &str| json!({ "name": name, "text": "MIT" });
        let own = json!([license("left-pad"), license("svelte")]).to_string();
        let install = |sequence| {
            let next = manifest(sequence, &[("licenses.json", &own), ("main.hbc", "code")]);
            for file in phone.accept(&next, 0)["files"].as_array().unwrap() {
                let path = file["path"].as_str().unwrap();
                let text = if path.ends_with("main.hbc") {
                    "code"
                } else {
                    &own
                };
                fs::write(path, text).unwrap();
            }
            let binary = json!([license("hermes"), license("svelte")]).to_string();
            let request = json!({ "manifest": next.to_string(), "key": 0, "licenses": binary });
            assert_eq!(phone.ask("finish", request)["id"], id(&next));
            phone
                .launch()
                .map(|folder| phone.root.join(folder))
                .unwrap()
        };
        for sequence in [11, 12] {
            let listed = fs::read_to_string(install(sequence).join(LICENSES)).unwrap();
            phone.live();
            assert_eq!(
                serde_json::from_str::<Value>(&listed).unwrap(),
                json!([license("hermes"), license("svelte"), license("left-pad")])
            );
        }
    }

    #[test]
    fn a_manifest_is_opened_only_in_a_known_format() {
        let phone = Phone::new();
        let open = |envelope: Value| phone.ask("open", json!({ "envelope": envelope.to_string() }));
        let text = update(11).to_string();
        let opened = open(json!({ "format": 1, "manifest": text, "signature": "c2ln" }));
        assert_eq!(opened["signed"], format!("nativium update 1\n{text}"));
        assert_eq!(opened["signature"], "c2ln");
        let next = open(json!({ "format": 2, "manifest": text, "signature": "c2ln" }));
        assert_eq!(error(&next), "NotSupportedError");
        for wrong in [json!({}), json!([]), json!({ "format": 1, "manifest": {} })] {
            assert_eq!(error(&open(wrong)), "DataError");
        }
        assert_eq!(
            error(&phone.ask("open", json!({ "envelope": "<html>" }))),
            "DataError"
        );
    }
}
