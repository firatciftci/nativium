use serde_json::{Value, json};

use crate::Core;
use crate::container::Lookup;
use crate::tree::{HTML, NodeId};

impl Core {
    pub(crate) fn declared(&mut self, id: NodeId) -> Value {
        self.update();
        if self.tree.element(id).is_none() {
            return Value::Null;
        }
        let parent = self.tree.node(id).parent.filter(|_| id != HTML);
        let lookup = Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem: if parent.is_some() {
                self.styles[HTML]
                    .as_deref()
                    .map_or(self.env.medium(), |style| style.font_size)
            } else {
                self.env.medium()
            },
            rlh: if parent.is_some() {
                self.rlh
            } else {
                self.initial_line()
            },
            viewport: [self.env.width, self.env.height],
            measurer: self.measurer.as_ref(),
        };
        json!(
            self.styler
                .declared(&lookup, id)
                .into_iter()
                .map(|(agent, declaration)| json!([
                    agent,
                    declaration.name,
                    declaration.value,
                    declaration.important
                ]))
                .collect::<Vec<Value>>()
        )
    }
}
