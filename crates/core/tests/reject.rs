use nativium_core::text::Ahem;
use nativium_core::tree::BODY;
use nativium_core::{Core, OpError, Rejection, op};

#[derive(Default)]
struct Batch {
    words: Vec<u32>,
    strings: Vec<String>,
}

impl Batch {
    fn string(&mut self, value: &str) -> u32 {
        self.strings.push(value.to_owned());
        (self.strings.len() - 1) as u32
    }

    fn op(&mut self, words: &[u32]) -> &mut Self {
        self.words.extend(words);
        self
    }

    fn create(&mut self, id: u32, tag: &str) -> &mut Self {
        let tag = self.string(tag);
        self.op(&[op::CREATE_ELEMENT, id, tag])
    }

    fn insert(&mut self, parent: u32, id: u32) -> &mut Self {
        self.op(&[op::INSERT, parent, id, op::NONE])
    }

    fn attr(&mut self, id: u32, name: &str, value: &str) -> &mut Self {
        let (name, value) = (self.string(name), self.string(value));
        self.op(&[op::SET_ATTR, id, name, value])
    }

    fn send(&self, core: &mut Core) -> Result<(), Vec<Rejection>> {
        let result = core.apply(&self.words, &self.strings);
        core.update();
        result
    }
}

fn reasons(result: Result<(), Vec<Rejection>>) -> Vec<(u32, OpError)> {
    result
        .err()
        .unwrap_or_default()
        .into_iter()
        .map(|rejection| (rejection.code, rejection.reason))
        .collect()
}

fn width(core: &mut Core, id: u32) -> Option<f32> {
    core.absolute_frame(id).map(|frame| frame.width)
}

#[test]
fn a_rejected_op_leaves_the_ops_after_it() {
    let plants: [(&[u32], OpError); 4] = [
        (&[op::INSERT, BODY, 99, op::NONE], OpError::MissingNode(99)),
        (&[op::REMOVE, 99], OpError::MissingNode(99)),
        (&[op::CREATE_TEXT, 9, 77], OpError::MissingString(77)),
        (&[op::INSERT, 2, BODY, op::NONE], OpError::Hierarchy),
    ];
    for (plant, reason) in plants {
        let mut core = Core::new(Box::new(Ahem));
        let mut batch = Batch::default();
        batch.create(2, "div").insert(BODY, 2).op(plant);
        batch.create(3, "div").insert(2, 3);
        batch.attr(3, "style", "width: 30px; height: 10px");
        assert_eq!(reasons(batch.send(&mut core)), [(plant[0], reason)]);
        assert_eq!(width(&mut core, 3), Some(30.0));
    }
}

#[test]
fn an_unreadable_op_ends_the_batch() {
    for (plant, reason) in [
        (&[999_u32, 1, 2][..], OpError::Unknown),
        (&[op::INSERT, BODY][..], OpError::Truncated),
    ] {
        let mut core = Core::new(Box::new(Ahem));
        let mut batch = Batch::default();
        batch.create(2, "div").insert(BODY, 2).op(plant);
        assert_eq!(reasons(batch.send(&mut core)), [(plant[0], reason)]);
        assert!(width(&mut core, 2).is_some());
    }
}

#[test]
fn an_iframe_under_its_old_document_is_rejected() {
    let mut core = Core::new(Box::new(Ahem));
    let mut batch = Batch::default();
    batch.create(2, "iframe").insert(BODY, 2);
    batch.create(4, "html").create(5, "body").insert(4, 5);
    batch.op(&[op::ATTACH_FRAME, 2, 3]).insert(3, 4);
    batch.send(&mut core).expect("ops apply");
    let mut batch = Batch::default();
    batch.op(&[op::REMOVE, 2, op::ATTACH_FRAME, 2, op::NONE]);
    batch.insert(5, 2);
    assert_eq!(
        reasons(batch.send(&mut core)),
        [(op::INSERT, OpError::Hierarchy)]
    );
}

#[test]
fn a_document_holding_an_iframe_cannot_be_its_frame() {
    let mut core = Core::new(Box::new(Ahem));
    let mut batch = Batch::default();
    batch
        .create(2, "iframe")
        .op(&[op::CREATE_FRAGMENT, 3])
        .insert(3, 2);
    batch.op(&[op::ATTACH_FRAME, 2, 3]);
    assert_eq!(
        reasons(batch.send(&mut core)),
        [(op::ATTACH_FRAME, OpError::Hierarchy)]
    );
}

#[test]
fn a_slot_moves_into_the_node_it_holds() {
    let mut core = Core::new(Box::new(Ahem));
    let mut batch = Batch::default();
    batch.create(2, "div").insert(BODY, 2);
    batch.op(&[op::ATTACH_SHADOW, 2, 3]);
    batch.create(4, "slot").insert(3, 4);
    batch.create(5, "p").insert(2, 5);
    batch.op(&[op::ASSIGN_SLOT, 4, op::NONE, op::ASSIGN_SLOT, 4, 5]);
    batch.send(&mut core).expect("ops apply");
    assert!(width(&mut core, 5).is_some());
    let mut batch = Batch::default();
    batch.insert(5, 4).op(&[op::ASSIGN_SLOT, 4, op::NONE]);
    batch.send(&mut core).expect("the move applies");
    assert_eq!(width(&mut core, 5), None);
    let mut batch = Batch::default();
    batch.op(&[op::ASSIGN_SLOT, 4, op::NONE, op::ASSIGN_SLOT, 4, 5]);
    assert_eq!(
        reasons(batch.send(&mut core)),
        [(op::ASSIGN_SLOT, OpError::Hierarchy)]
    );
}

#[test]
fn a_tree_that_holds_a_slot_moves_into_the_node_the_slot_shows() {
    for into_shadow in [false, true] {
        let mut core = Core::new(Box::new(Ahem));
        let mut batch = Batch::default();
        batch.create(2, "div").insert(BODY, 2);
        batch.op(&[op::ATTACH_SHADOW, 2, 3]);
        batch.create(4, "div").insert(3, 4);
        batch.create(5, "slot").insert(4, 5);
        batch.create(6, "p").insert(2, 6);
        batch.create(7, "b").insert(6, 7);
        batch.op(&[op::ATTACH_SHADOW, 6, 8]);
        batch.op(&[op::ASSIGN_SLOT, 5, op::NONE, op::ASSIGN_SLOT, 5, 6]);
        batch.send(&mut core).expect("ops apply");
        assert!(width(&mut core, 6).is_some());
        let mut batch = Batch::default();
        batch.insert(if into_shadow { 8 } else { 6 }, 4);
        batch.op(&[op::ASSIGN_SLOT, 5, op::NONE]);
        batch.send(&mut core).expect("the move applies");
        assert_eq!(width(&mut core, 6), None);
        assert_eq!(width(&mut core, 4), None);
        let mut batch = Batch::default();
        batch.insert(BODY, 6);
        batch.send(&mut core).expect("the move back applies");
        assert!(width(&mut core, 6).is_some());
        assert_eq!(width(&mut core, 4).is_some(), into_shadow);
    }
}

fn page() -> Batch {
    let mut batch = Batch::default();
    let css = batch.string("p { height: 10px }");
    batch.op(&[op::ADD_SHEET, 1, css]);
    batch.create(2, "div").create(3, "p").create(4, "p");
    let text = batch.string("text");
    batch.op(&[op::CREATE_TEXT, 5, text]);
    batch.attr(2, "class", "a");
    batch.op(&[op::INSERT, 2, 4, op::NONE, op::INSERT, 2, 3, 4]);
    batch.insert(3, 5).insert(0, BODY).insert(BODY, 2);
    batch
}

fn reconcile(core: &mut Core, batch: &Batch) -> String {
    let words = [&[op::RECONCILE], batch.words.as_slice()].concat();
    core.apply(&words, &batch.strings)
        .expect("the repair applies");
    core.update();
    core.text_request(r#"{"op":"reconciled"}"#)
}

#[test]
fn a_reconciling_batch_changes_only_what_differs() {
    let mut core = Core::new(Box::new(Ahem));
    page().send(&mut core).expect("ops apply");
    assert_eq!(reconcile(&mut core, &page()), "0");
    let mut batch = Batch::default();
    let css = batch.string("p { height: 40px }");
    batch.op(&[op::REMOVE, 3, op::ADD_SHEET, 2, css]);
    batch.create(6, "i").insert(2, 6);
    batch.attr(2, "id", "stale").attr(2, "class", "b");
    batch.send(&mut core).expect("ops apply");
    assert_eq!(width(&mut core, 3), None);
    assert_eq!(reconcile(&mut core, &page()), "5");
    assert_eq!(width(&mut core, 6), None);
    assert_eq!(core.absolute_frame(3).map(|frame| frame.height), Some(10.0));
    assert_eq!(reconcile(&mut core, &page()), "0");
}

#[test]
fn a_reconciling_batch_turns_a_tree_inside_out() {
    let mut core = Core::new(Box::new(Ahem));
    let mut batch = Batch::default();
    batch.create(2, "div").create(3, "div");
    batch.insert(0, BODY).insert(BODY, 2).insert(2, 3);
    batch.send(&mut core).expect("ops apply");
    let mut batch = Batch::default();
    batch.create(2, "div").create(3, "div");
    batch.insert(3, 2).insert(BODY, 3).insert(0, BODY);
    reconcile(&mut core, &batch);
    assert!(width(&mut core, 2).is_some());
    assert_eq!(reconcile(&mut core, &batch), "0");
}

#[test]
fn a_node_the_repair_does_not_name_is_gone_until_it_is_created_again() {
    let mut core = Core::new(Box::new(Ahem));
    let mut batch = page();
    let text = batch.string("held");
    batch.op(&[op::CREATE_TEXT, 9, text]);
    batch.send(&mut core).expect("ops apply");
    assert_eq!(reconcile(&mut core, &page()), "0");
    let mut held = Batch::default();
    held.insert(2, 9);
    assert_eq!(
        reasons(held.send(&mut core)),
        [(op::INSERT, OpError::MissingNode(9))]
    );
    let mut batch = Batch::default();
    let text = batch.string("held");
    batch.op(&[op::CREATE_TEXT, 9, text]).insert(2, 9);
    batch.send(&mut core).expect("ops apply");
    assert!(width(&mut core, 9).is_some_and(|width| width > 0.0));
}

#[test]
fn a_reconciling_batch_clears_what_an_image_left_behind() {
    let leftovers: [&[u32]; 2] = [
        &[op::SET_ORIENTATION, 2, 6],
        &[
            op::SET_INTRINSIC_SIZE,
            2,
            20.0_f32.to_bits(),
            80.0_f32.to_bits(),
            0.25_f32.to_bits(),
        ],
    ];
    for leftover in leftovers {
        let mut core = Core::new(Box::new(Ahem));
        let mut image = Batch::default();
        image.create(2, "img").insert(0, BODY).insert(BODY, 2);
        image.op(&[op::SET_NATURAL_SIZE, 2, 100, 50]);
        image.send(&mut core).expect("ops apply");
        let before = width(&mut core, 2);
        let mut batch = Batch::default();
        batch.op(leftover);
        batch.send(&mut core).expect("ops apply");
        assert_ne!(reconcile(&mut core, &image), "0");
        assert_eq!(width(&mut core, 2), before);
        assert_eq!(reconcile(&mut core, &image), "0");
    }
}

#[test]
fn a_reconciling_batch_draws_text_fields_again() {
    let mut core = Core::new(Box::new(Ahem));
    let mut batch = Batch::default();
    batch
        .create(2, "input")
        .create(3, "textarea")
        .create(4, "p");
    batch.op(&[op::INSERT, BODY, 4, op::NONE, op::INSERT, BODY, 3, 4]);
    batch.op(&[op::INSERT, BODY, 2, 3]).insert(0, BODY);
    batch.send(&mut core).expect("ops apply");
    core.take_changes();
    assert_eq!(reconcile(&mut core, &batch), "0");
    let mut fields = core.take_changes().attributes;
    fields.sort_unstable();
    fields.dedup();
    assert_eq!(fields, [2, 3]);
}
