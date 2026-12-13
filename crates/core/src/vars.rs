use rustc_hash::FxHashMap as HashMap;
use std::rc::Rc;

const FLATTEN: usize = 24;

#[derive(Clone, Debug, Default)]
pub struct Vars {
    base: Rc<HashMap<String, String>>,
    own: HashMap<String, Option<String>>,
}

impl Vars {
    pub fn get(&self, name: &str) -> Option<&String> {
        match self.own.get(name) {
            Some(value) => value.as_ref(),
            None => self.base.get(name),
        }
    }

    pub fn contains_key(&self, name: &str) -> bool {
        self.get(name).is_some()
    }

    pub fn insert(&mut self, name: String, value: String) {
        self.set(name, Some(value));
        self.settle();
    }

    pub fn remove(&mut self, name: &str) {
        self.set(name.to_owned(), None);
        self.settle();
    }

    pub fn set(&mut self, name: String, value: Option<String>) {
        if self.base.get(&name) == value.as_ref() {
            self.own.remove(&name);
        } else {
            self.own.insert(name, value);
        }
    }

    pub fn iter(&self) -> impl Iterator<Item = (&String, &String)> {
        self.base
            .iter()
            .filter(|(name, _)| !self.own.contains_key(*name))
            .chain(
                self.own
                    .iter()
                    .filter_map(|(name, value)| value.as_ref().map(|value| (name, value))),
            )
    }

    pub fn keys(&self) -> impl Iterator<Item = &String> {
        self.iter().map(|(name, _)| name)
    }

    pub fn changed(&self, other: &Self) -> Vec<String> {
        let mut names = Vec::new();
        if Rc::ptr_eq(&self.base, &other.base) {
            for name in self.own.keys() {
                if self.get(name) != other.get(name) {
                    names.push(name.clone());
                }
            }
            for name in other.own.keys() {
                if !self.own.contains_key(name) && self.get(name) != other.get(name) {
                    names.push(name.clone());
                }
            }
            return names;
        }
        for (name, value) in self.iter() {
            if other.get(name) != Some(value) {
                names.push(name.clone());
            }
        }
        for name in other.keys() {
            if !self.contains_key(name) {
                names.push(name.clone());
            }
        }
        names
    }

    pub fn settle(&mut self) {
        if self.own.len() <= FLATTEN {
            return;
        }
        let mut flat = (*self.base).clone();
        for (name, value) in self.own.drain() {
            match value {
                Some(value) => flat.insert(name, value),
                None => flat.remove(&name),
            };
        }
        self.base = Rc::new(flat);
    }

    #[cfg(test)]
    pub fn shares_base(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.base, &other.base)
    }
}

impl PartialEq for Vars {
    fn eq(&self, other: &Self) -> bool {
        if Rc::ptr_eq(&self.base, &other.base) {
            return self
                .own
                .keys()
                .chain(other.own.keys())
                .all(|name| self.get(name) == other.get(name));
        }
        self.iter().count() == other.iter().count()
            && self
                .iter()
                .all(|(name, value)| other.get(name) == Some(value))
    }
}

impl Eq for Vars {}

impl FromIterator<(String, String)> for Vars {
    fn from_iter<I: IntoIterator<Item = (String, String)>>(entries: I) -> Self {
        Self {
            base: Rc::new(entries.into_iter().collect()),
            own: HashMap::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Vars;

    fn base(count: usize) -> Vars {
        (0..count)
            .map(|i| (format!("--v{i}"), i.to_string()))
            .collect()
    }

    #[test]
    fn reads_own_values_over_the_base() {
        let mut vars = base(3);
        vars.insert("--v1".to_owned(), "x".to_owned());
        vars.insert("--new".to_owned(), "y".to_owned());
        vars.remove("--v2");
        assert_eq!(vars.get("--v0").map(String::as_str), Some("0"));
        assert_eq!(vars.get("--v1").map(String::as_str), Some("x"));
        assert_eq!(vars.get("--v2"), None);
        assert_eq!(vars.get("--new").map(String::as_str), Some("y"));
        let mut entries: Vec<(String, String)> = vars
            .iter()
            .map(|(name, value)| (name.clone(), value.clone()))
            .collect();
        entries.sort();
        assert_eq!(
            entries,
            [("--new", "y"), ("--v0", "0"), ("--v1", "x")]
                .map(|(name, value)| (name.to_owned(), value.to_owned()))
        );
    }

    #[test]
    fn compares_by_value_whatever_the_layers() {
        let mut layered = base(3);
        layered.insert("--v1".to_owned(), "x".to_owned());
        let mut flat: Vars = [("--v0", "0"), ("--v1", "x"), ("--v2", "2")]
            .map(|(name, value)| (name.to_owned(), value.to_owned()))
            .into_iter()
            .collect();
        assert_eq!(layered, flat);
        flat.insert("--v2".to_owned(), "z".to_owned());
        assert_ne!(layered, flat);
        let mut same = layered.clone();
        same.insert("--v1".to_owned(), "1".to_owned());
        assert_eq!(same, base(3));
        assert_eq!(same.changed(&layered), vec!["--v1".to_owned()]);
    }

    #[test]
    fn overrides_keep_sharing_a_large_base() {
        let parent = base(300);
        let mut child = parent.clone();
        for round in 0..100 {
            child.insert("--v7".to_owned(), round.to_string());
        }
        assert!(child.shares_base(&parent));
        let mut wide = parent.clone();
        for i in 0..40 {
            wide.insert(format!("--w{i}"), i.to_string());
        }
        assert!(!wide.shares_base(&parent));
        assert_eq!(wide.get("--w39").map(String::as_str), Some("39"));
        assert_eq!(wide.get("--v299").map(String::as_str), Some("299"));
    }
}
