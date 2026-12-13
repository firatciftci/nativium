use rustc_hash::FxHashMap as HashMap;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard};

pub type Wake = Box<dyn Fn() + Send>;

pub const DISENTANGLED: &str = "5";

pub struct Message {
    pub port: u32,
    pub json: String,
    pub data: Vec<u8>,
    pub ports: Vec<u32>,
    seq: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Owner {
    Runtime(u32),
    InFlight,
}

struct Port {
    owner: Owner,
    peer: Option<u32>,
    group: Option<String>,
    queue: VecDeque<Message>,
    started: bool,
}

struct Runtime {
    wake: Wake,
    parent: Option<u32>,
    scheduled: bool,
}

#[derive(Clone)]
pub struct Blob {
    pub kind: String,
    pub bytes: Arc<[u8]>,
    runtime: u32,
}

fn blob_key(url: &str) -> &str {
    url.split_once('#').map_or(url, |(key, _)| key)
}

#[derive(Default)]
pub struct Router {
    ports: HashMap<u32, Port>,
    runtimes: HashMap<u32, Runtime>,
    groups: HashMap<String, Vec<u32>>,
    blobs: HashMap<String, Blob>,
    next_port: u32,
    next_runtime: u32,
    seq: u64,
}

impl Router {
    pub fn attach(&mut self, wake: Wake, parent: Option<u32>) -> u32 {
        self.next_runtime += 1;
        let id = self.next_runtime;
        self.runtimes.insert(
            id,
            Runtime {
                wake,
                parent,
                scheduled: false,
            },
        );
        id
    }

    pub fn set_wake(&mut self, runtime: u32, wake: Wake) {
        let Some(entry) = self.runtimes.get_mut(&runtime) else {
            return;
        };
        entry.wake = wake;
        entry.scheduled = false;
        let owned: Vec<u32> = self
            .ports
            .iter()
            .filter(|(_, port)| port.owner == Owner::Runtime(runtime))
            .map(|(id, _)| *id)
            .collect();
        for id in owned {
            self.notify(id);
        }
    }

    pub fn wake(&self, runtime: u32) {
        if let Some(entry) = self.runtimes.get(&runtime) {
            (entry.wake)();
        }
    }

    pub fn detach(&mut self, runtime: u32) {
        if self.runtimes.remove(&runtime).is_none() {
            return;
        }
        let children: Vec<u32> = self
            .runtimes
            .iter()
            .filter(|(_, entry)| entry.parent == Some(runtime))
            .map(|(id, _)| *id)
            .collect();
        for child in children {
            self.detach(child);
        }
        self.blobs.retain(|_, blob| blob.runtime != runtime);
        let owned: Vec<u32> = self
            .ports
            .iter()
            .filter(|(_, port)| port.owner == Owner::Runtime(runtime))
            .map(|(id, _)| *id)
            .collect();
        for id in owned {
            self.remove(id);
        }
    }

    fn create(&mut self, runtime: u32, peer: Option<u32>, group: Option<String>) -> u32 {
        self.next_port += 1;
        let id = self.next_port;
        self.ports.insert(
            id,
            Port {
                owner: Owner::Runtime(runtime),
                peer,
                group,
                queue: VecDeque::new(),
                started: false,
            },
        );
        id
    }

    pub fn channel(&mut self, runtime: u32) -> (u32, u32) {
        if !self.runtimes.contains_key(&runtime) {
            return (0, 0);
        }
        let first = self.create(runtime, None, None);
        let second = self.create(runtime, Some(first), None);
        if let Some(port) = self.ports.get_mut(&first) {
            port.peer = Some(second);
        }
        (first, second)
    }

    pub fn join(&mut self, runtime: u32, name: &str) -> u32 {
        if !self.runtimes.contains_key(&runtime) {
            return 0;
        }
        let id = self.create(runtime, None, Some(name.to_owned()));
        self.groups.entry(name.to_owned()).or_default().push(id);
        id
    }

    fn owns(&self, runtime: u32, port: u32) -> bool {
        self.ports
            .get(&port)
            .is_some_and(|port| port.owner == Owner::Runtime(runtime))
    }

    pub fn post(
        &mut self,
        runtime: u32,
        port: u32,
        json: String,
        data: Vec<u8>,
        ports: Vec<u32>,
    ) -> bool {
        if !self.owns(runtime, port) || ports.iter().any(|id| !self.owns(runtime, *id)) {
            return false;
        }
        for id in &ports {
            if let Some(moved) = self.ports.get_mut(id) {
                moved.owner = Owner::InFlight;
                moved.started = false;
            }
        }
        let Some(source) = self.ports.get(&port) else {
            return false;
        };
        let targets: Vec<u32> = match (&source.group, source.peer) {
            (Some(name), _) => self
                .groups
                .get(name)
                .map(|members| members.iter().copied().filter(|id| *id != port).collect())
                .unwrap_or_default(),
            (None, Some(peer)) => vec![peer],
            (None, None) => Vec::new(),
        };
        if targets.is_empty() {
            for id in ports {
                self.remove(id);
            }
            return true;
        }
        let shared = ports;
        for (index, target) in targets.iter().enumerate() {
            self.seq += 1;
            let message = Message {
                port: *target,
                json: json.clone(),
                data: data.clone(),
                ports: if index == 0 {
                    shared.clone()
                } else {
                    Vec::new()
                },
                seq: self.seq,
            };
            if let Some(port) = self.ports.get_mut(target) {
                port.queue.push_back(message);
            }
            self.notify(*target);
        }
        true
    }

    fn notify(&mut self, port: u32) {
        let Some(port) = self.ports.get(&port) else {
            return;
        };
        let Owner::Runtime(runtime) = port.owner else {
            return;
        };
        if !port.started || port.queue.is_empty() {
            return;
        }
        if let Some(runtime) = self.runtimes.get_mut(&runtime)
            && !runtime.scheduled
        {
            runtime.scheduled = true;
            (runtime.wake)();
        }
    }

    pub fn start(&mut self, runtime: u32, port: u32) {
        if !self.owns(runtime, port) {
            return;
        }
        if let Some(entry) = self.ports.get_mut(&port) {
            entry.started = true;
        }
        self.notify(port);
    }

    pub fn close(&mut self, runtime: u32, port: u32) {
        if self.owns(runtime, port) {
            self.remove(port);
        }
    }

    fn remove(&mut self, id: u32) {
        let Some(port) = self.ports.remove(&id) else {
            return;
        };
        if let Some(peer_id) = port.peer
            && let Some(peer) = self.ports.get_mut(&peer_id)
        {
            peer.peer = None;
            self.seq += 1;
            peer.queue.push_back(Message {
                port: peer_id,
                json: DISENTANGLED.to_owned(),
                data: Vec::new(),
                ports: Vec::new(),
                seq: self.seq,
            });
            self.notify(peer_id);
        }
        if let Some(name) = &port.group
            && let Some(members) = self.groups.get_mut(name)
        {
            members.retain(|member| *member != id);
            if members.is_empty() {
                self.groups.remove(name);
            }
        }
        for message in port.queue {
            for inner in message.ports {
                self.remove(inner);
            }
        }
    }

    pub fn transfer(&mut self, from: u32, port: u32, to: u32) -> bool {
        if !self.owns(from, port) || !self.runtimes.contains_key(&to) {
            return false;
        }
        if let Some(entry) = self.ports.get_mut(&port) {
            entry.owner = Owner::Runtime(to);
            entry.started = false;
        }
        true
    }

    pub fn next(&mut self, runtime: u32) -> Option<Message> {
        let found = self
            .ports
            .iter()
            .filter(|(_, port)| port.owner == Owner::Runtime(runtime) && port.started)
            .filter_map(|(id, port)| port.queue.front().map(|message| (message.seq, *id)))
            .min();
        let Some((_, id)) = found else {
            if let Some(entry) = self.runtimes.get_mut(&runtime) {
                entry.scheduled = false;
            }
            return None;
        };
        let message = self.ports.get_mut(&id)?.queue.pop_front()?;
        for inner in &message.ports {
            if let Some(port) = self.ports.get_mut(inner) {
                port.owner = Owner::Runtime(runtime);
                port.started = false;
            }
        }
        Some(message)
    }

    pub fn ports(&self) -> usize {
        self.ports.len()
    }

    pub fn register_blob(&mut self, runtime: u32, url: &str, kind: String, bytes: Vec<u8>) -> bool {
        if !self.runtimes.contains_key(&runtime) {
            return false;
        }
        self.blobs.insert(
            blob_key(url).to_owned(),
            Blob {
                kind,
                bytes: bytes.into(),
                runtime,
            },
        );
        true
    }

    pub fn revoke_blob(&mut self, url: &str) {
        self.blobs.remove(blob_key(url));
    }

    pub fn blob(&self, url: &str) -> Option<Blob> {
        self.blobs.get(blob_key(url)).cloned()
    }
}

static ROUTER: Mutex<Option<Router>> = Mutex::new(None);

pub fn with<T>(body: impl FnOnce(&mut Router) -> T) -> T {
    let mut guard: MutexGuard<'_, Option<Router>> = ROUTER
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    body(guard.get_or_insert_with(Router::default))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn counter() -> (Arc<AtomicUsize>, Wake) {
        let count = Arc::new(AtomicUsize::new(0));
        let inner = count.clone();
        (
            count,
            Box::new(move || {
                inner.fetch_add(1, Ordering::SeqCst);
            }),
        )
    }

    fn text(message: &Message) -> &str {
        &message.json
    }

    #[test]
    fn wakes_a_runtime_on_request() {
        let mut router = Router::default();
        let (wakes, wake) = counter();
        let runtime = router.attach(wake, None);
        router.wake(runtime);
        router.wake(runtime + 1);
        assert_eq!(wakes.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn delivers_in_order_once_started() {
        let mut router = Router::default();
        let (wakes, wake) = counter();
        let runtime = router.attach(wake, None);
        let (a, b) = router.channel(runtime);
        assert!(router.post(runtime, a, "1".into(), Vec::new(), Vec::new()));
        assert!(router.post(runtime, a, "2".into(), Vec::new(), Vec::new()));
        assert_eq!(wakes.load(Ordering::SeqCst), 0);
        assert!(router.next(runtime).is_none());
        router.start(runtime, b);
        assert_eq!(wakes.load(Ordering::SeqCst), 1);
        assert_eq!(text(&router.next(runtime).unwrap()), "1");
        assert_eq!(text(&router.next(runtime).unwrap()), "2");
        assert!(router.next(runtime).is_none());
        router.post(runtime, a, "3".into(), Vec::new(), Vec::new());
        assert_eq!(wakes.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn transferred_ports_keep_their_queue() {
        let mut router = Router::default();
        let (_, wake) = counter();
        let main = router.attach(wake, None);
        let (_, other) = counter();
        let worker = router.attach(other, Some(main));
        let (to_worker, scope) = router.channel(main);
        assert!(router.transfer(main, scope, worker));
        router.start(worker, scope);
        let (x, y) = router.channel(main);
        router.post(main, x, "early".into(), Vec::new(), Vec::new());
        assert!(router.post(main, to_worker, "port".into(), Vec::new(), vec![y]));
        assert!(!router.post(main, y, "stolen".into(), Vec::new(), Vec::new()));
        let carried = router.next(worker).unwrap();
        assert_eq!(carried.ports, vec![y]);
        router.start(worker, y);
        assert_eq!(text(&router.next(worker).unwrap()), "early");
        assert!(router.post(worker, y, "back".into(), Vec::new(), Vec::new()));
        router.start(main, x);
        assert_eq!(text(&router.next(main).unwrap()), "back");
    }

    #[test]
    fn detaching_closes_owned_ports() {
        let mut router = Router::default();
        let (_, wake) = counter();
        let main = router.attach(wake, None);
        let (_, other) = counter();
        let worker = router.attach(other, Some(main));
        let (a, b) = router.channel(main);
        router.transfer(main, b, worker);
        let (c, d) = router.channel(main);
        router.post(main, a, "carry".into(), Vec::new(), vec![d]);
        let (_, nested) = counter();
        let child = router.attach(nested, Some(worker));
        router.channel(child);
        router.detach(worker);
        assert!(router.post(main, a, "lost".into(), Vec::new(), Vec::new()));
        assert_eq!(router.ports(), 2);
        router.close(main, a);
        router.close(main, c);
        assert_eq!(router.ports(), 0);
    }

    #[test]
    fn blobs_live_until_revoked_or_their_runtime_detaches() {
        let mut router = Router::default();
        let (_, wake) = counter();
        let main = router.attach(wake, None);
        let (_, other) = counter();
        let worker = router.attach(other, Some(main));
        assert!(router.register_blob(
            main,
            "blob:http://a.test/1",
            "text/plain".into(),
            b"hi".to_vec()
        ));
        assert!(router.register_blob(worker, "blob:http://a.test/2", String::new(), vec![1, 2]));
        assert!(!router.register_blob(99, "blob:http://a.test/3", String::new(), Vec::new()));
        let found = router.blob("blob:http://a.test/1#frag").unwrap();
        assert_eq!(
            (found.kind.as_str(), &*found.bytes),
            ("text/plain", &b"hi"[..])
        );
        assert!(router.blob("blob:http://a.test/2").is_some());
        router.detach(worker);
        assert!(router.blob("blob:http://a.test/2").is_none());
        router.revoke_blob("blob:http://a.test/1#other");
        assert!(router.blob("blob:http://a.test/1").is_none());
    }

    #[test]
    fn closing_a_port_tells_its_started_peer() {
        let mut router = Router::default();
        let (wakes, wake) = counter();
        let main = router.attach(wake, None);
        let (a, b) = router.channel(main);
        router.start(main, b);
        router.post(main, a, "last".into(), Vec::new(), Vec::new());
        router.close(main, a);
        assert_eq!(wakes.load(Ordering::SeqCst), 1);
        assert_eq!(text(&router.next(main).unwrap()), "last");
        let notice = router.next(main).unwrap();
        assert_eq!((notice.port, text(&notice)), (b, DISENTANGLED));
        assert!(router.post(main, b, "lost".into(), Vec::new(), Vec::new()));
        assert!(router.next(main).is_none());
    }

    #[test]
    fn broadcasts_to_every_other_member() {
        let mut router = Router::default();
        let (_, wake) = counter();
        let main = router.attach(wake, None);
        let (_, other) = counter();
        let worker = router.attach(other, Some(main));
        let first = router.join(main, "news");
        let second = router.join(worker, "news");
        let third = router.join(main, "news");
        router.join(main, "other");
        router.start(worker, second);
        router.start(main, third);
        router.start(main, first);
        router.post(main, first, "hi".into(), Vec::new(), Vec::new());
        assert_eq!(router.next(worker).unwrap().port, second);
        let local = router.next(main).unwrap();
        assert_eq!((local.port, text(&local)), (third, "hi"));
        assert!(router.next(main).is_none());
        router.close(worker, second);
        router.close(main, third);
        router.close(main, first);
        assert!(!router.groups.contains_key("news"));
    }
}
