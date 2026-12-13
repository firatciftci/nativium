use nativium_core::style::Env;
use nativium_core::text::Ahem;
use nativium_core::tree::BODY;
use nativium_core::{Core, op};
use serde_json::{Value, json};

fn core_with(css: &str, class: &str) -> (Core, u32) {
    let strings: Vec<String> = ["div", "class", class, css].map(str::to_owned).to_vec();
    let words = [
        op::ADD_SHEET,
        1,
        3,
        op::CREATE_ELEMENT,
        2,
        0,
        op::SET_ATTR,
        2,
        1,
        2,
        op::INSERT,
        BODY,
        2,
        op::NONE,
    ];
    let mut core = Core::new(Box::new(Ahem));
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        ..Env::default()
    });
    core.apply(&words, &strings).expect("ops apply");
    core.update();
    (core, 2)
}

fn set_class(core: &mut Core, id: u32, class: &str) {
    let strings = vec!["class".to_owned(), class.to_owned()];
    core.apply(&[op::SET_ATTR, id, 0, 1], &strings)
        .expect("set class");
    core.update();
}

fn value(core: &mut Core, id: u32, name: &str) -> String {
    core.css_value(id, name).unwrap_or_default()
}

fn width(core: &mut Core, id: u32) -> f32 {
    core.absolute_frame(id).expect("laid out").width
}

fn number(core: &mut Core, id: u32, name: &str) -> f64 {
    value(core, id, name).parse().expect("number")
}

fn request(core: &mut Core, body: Value) -> Value {
    serde_json::from_str(&core.animation_request(&body.to_string())).expect("json")
}

fn events(core: &mut Core) -> Vec<(String, f64)> {
    request(core, json!({"op": "events"}))
        .as_array()
        .expect("events")
        .iter()
        .map(|event| {
            (
                event["type"].as_str().unwrap_or("").to_owned(),
                event["elapsedTime"].as_f64().unwrap_or(-1.0),
            )
        })
        .filter(|(kind, _)| kind.starts_with("transition") || kind.starts_with("animation"))
        .collect()
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-3
}

const FADE: &str = ".a { opacity: 1; transition: opacity 1s linear; } .b { opacity: 0; }";

#[test]
fn transitions_start_on_change_and_fire_events_in_order() {
    let (mut core, id) = core_with(FADE, "a");
    core.tick(1000.0);
    set_class(&mut core, id, "a b");
    assert_eq!(value(&mut core, id, "opacity"), "1");
    core.tick(1000.0);
    assert_eq!(
        events(&mut core),
        vec![
            ("transitionrun".to_owned(), 0.0),
            ("transitionstart".to_owned(), 0.0)
        ]
    );
    core.tick(1250.0);
    assert!(close(number(&mut core, id, "opacity"), 0.75));
    let flags = core.tick(2000.0);
    assert_eq!(value(&mut core, id, "opacity"), "0");
    assert_eq!(events(&mut core), vec![("transitionend".to_owned(), 1.0)]);
    assert_eq!(flags & nativium_core::ffi::SN_TICK_ACTIVE, 0);
}

#[test]
fn reversed_transitions_shorten_by_the_progress_made() {
    let (mut core, id) = core_with(FADE, "a");
    set_class(&mut core, id, "a b");
    core.tick(0.0);
    core.tick(250.0);
    assert!(close(number(&mut core, id, "opacity"), 0.75));
    set_class(&mut core, id, "a");
    let listed = request(&mut core, json!({"op": "list"}));
    assert!(close(
        listed[0]["timing"]["duration"].as_f64().unwrap(),
        250.0
    ));
    core.tick(250.0);
    core.tick(375.0);
    assert!(close(number(&mut core, id, "opacity"), 0.875));
    let kinds: Vec<String> = events(&mut core)
        .into_iter()
        .map(|(kind, _)| kind)
        .collect();
    assert_eq!(
        kinds,
        [
            "transitionrun",
            "transitionstart",
            "transitioncancel",
            "transitionrun",
            "transitionstart"
        ]
    );
}

#[test]
fn display_none_cancels_transitions_and_animations() {
    let css = ".a { opacity: 1; transition: opacity 1s; animation: spin 1s infinite; }
               .b { opacity: 0; } .gone { display: none; }
               @keyframes spin { to { rotate: 360deg; } }";
    let (mut core, id) = core_with(css, "a");
    set_class(&mut core, id, "a b");
    core.tick(0.0);
    core.tick(100.0);
    events(&mut core);
    set_class(&mut core, id, "a b gone");
    let kinds: Vec<String> = events(&mut core)
        .into_iter()
        .map(|(kind, _)| kind)
        .collect();
    assert_eq!(kinds, ["transitioncancel", "animationcancel"]);
    assert_eq!(request(&mut core, json!({"op": "list"})), json!([]));
    assert_eq!(core.tick(200.0) & nativium_core::ffi::SN_TICK_ACTIVE, 0);
}

#[test]
fn css_animations_iterate_alternate_and_fill() {
    let css = ".a { animation: grow 100ms linear -50ms 2.5 alternate forwards; }
               @keyframes grow { from { width: 0px; } to { width: 100px; } }";
    let (mut core, id) = core_with(css, "a");
    assert_eq!(width(&mut core, id), 50.0);
    core.tick(0.0);
    assert_eq!(events(&mut core), vec![("animationstart".to_owned(), 0.05)]);
    core.tick(75.0);
    assert_eq!(width(&mut core, id), 75.0);
    assert_eq!(
        events(&mut core),
        vec![("animationiteration".to_owned(), 0.1)]
    );
    core.tick(200.0);
    assert_eq!(events(&mut core), vec![("animationend".to_owned(), 0.25)]);
    assert_eq!(width(&mut core, id), 50.0);
}

#[test]
fn keyframes_resolve_vars_per_element_and_per_keyframe_easing() {
    let css = ".a { --from: 0.2; animation: fade 1s linear; }
               @keyframes fade {
                 from { opacity: var(--from, 1); animation-timing-function: steps(2, end); }
                 to { opacity: 1; }
               }";
    let (mut core, id) = core_with(css, "a");
    core.tick(0.0);
    core.tick(400.0);
    assert!(close(number(&mut core, id, "opacity"), 0.2));
    core.tick(600.0);
    assert!(close(number(&mut core, id, "opacity"), 0.6));
}

#[test]
fn important_declarations_beat_animations_but_not_transitions() {
    let css = ".a { opacity: 0.3 !important; animation: fade 1s linear; }
               .t { color: red !important; transition: color 1s linear; }
               .u { color: blue !important; }
               @keyframes fade { from { opacity: 0; } to { opacity: 1; } }";
    let (mut core, id) = core_with(css, "a t");
    core.tick(0.0);
    core.tick(500.0);
    assert_eq!(value(&mut core, id, "opacity"), "0.3");
    set_class(&mut core, id, "a t u");
    core.tick(500.0);
    core.tick(1000.0);
    assert_eq!(value(&mut core, id, "color"), "rgb(128, 0, 128)");
}

#[test]
fn script_animations_follow_the_web_animations_timing_model() {
    let (mut core, id) = core_with(".a { opacity: 1; }", "a");
    let created = request(
        &mut core,
        json!({
            "op": "animate",
            "target": id,
            "frames": [{"values": {"opacity": "0"}}, {"values": {"opacity": "1"}}],
            "timing": {"duration": 1000, "fill": "forwards", "easing": "linear"},
        }),
    );
    let animation = created["id"].clone();
    assert_eq!(created["playState"], "running");
    assert_eq!(created["pending"], true);
    assert_eq!(value(&mut core, id, "opacity"), "0");
    core.tick(100.0);
    let state = request(&mut core, json!({"op": "state", "id": animation}));
    assert_eq!(
        (state["pending"].clone(), state["startTime"].clone()),
        (json!(false), json!(100.0))
    );
    core.tick(350.0);
    assert!(close(number(&mut core, id, "opacity"), 0.25));
    request(&mut core, json!({"op": "pause", "id": animation}));
    core.tick(500.0);
    let paused = request(
        &mut core,
        json!({"op": "currentTime", "id": animation, "value": 800}),
    );
    assert_eq!(paused["playState"], "paused");
    assert!(close(number(&mut core, id, "opacity"), 0.8));
    request(&mut core, json!({"op": "play", "id": animation}));
    core.tick(600.0);
    request(
        &mut core,
        json!({"op": "playbackRate", "id": animation, "value": 2}),
    );
    core.tick(650.0);
    assert!(close(number(&mut core, id, "opacity"), 0.9));
    let finished = request(&mut core, json!({"op": "finish", "id": animation}));
    assert_eq!(finished["playState"], "finished");
    assert_eq!(value(&mut core, id, "opacity"), "1");
    let kinds: Vec<Value> = request(&mut core, json!({"op": "events"}))
        .as_array()
        .unwrap()
        .iter()
        .map(|event| event["type"].clone())
        .collect();
    assert_eq!(kinds.last(), Some(&json!("finish")));
    let reversed = request(&mut core, json!({"op": "reverse", "id": animation}));
    assert_eq!(reversed["playState"], "running");
    core.tick(700.0);
    core.tick(950.0);
    assert!(close(number(&mut core, id, "opacity"), 0.5));
    request(&mut core, json!({"op": "cancel", "id": animation}));
    assert_eq!(value(&mut core, id, "opacity"), "1");
}

#[test]
fn transforms_interpolate_and_serialize_as_matrices() {
    let (mut core, id) = core_with(".a { width: 100px; height: 100px; }", "a");
    request(
        &mut core,
        json!({
            "op": "animate",
            "target": id,
            "frames": [
                {"values": {"transform": "translateX(0px) rotate(0deg)"}},
                {"values": {"transform": "translateX(100px) rotate(90deg)"}},
            ],
            "timing": {"duration": 1000},
        }),
    );
    core.tick(0.0);
    core.tick(500.0);
    let half = std::f64::consts::FRAC_1_SQRT_2;
    let expected = format!("matrix({half}, {half}, -{half}, {half}, 50, 0)");
    let found = value(&mut core, id, "transform");
    let numbers = |text: &str| -> Vec<f64> {
        text.trim_start_matches("matrix(")
            .trim_end_matches(')')
            .split(", ")
            .map(|n| n.parse().unwrap())
            .collect()
    };
    for (a, b) in numbers(&found).iter().zip(numbers(&expected)) {
        assert!((a - b).abs() < 1e-3, "{found} vs {expected}");
    }
}

#[test]
fn removed_targets_drop_their_css_animations() {
    let css = ".a { animation: spin 1s infinite; } @keyframes spin { to { rotate: 1turn; } }";
    let (mut core, id) = core_with(css, "a");
    core.tick(0.0);
    assert_eq!(
        request(&mut core, json!({"op": "list"}))
            .as_array()
            .map(Vec::len),
        Some(1)
    );
    core.apply(&[op::REMOVE, id], &[]).expect("remove");
    core.update();
    assert_eq!(request(&mut core, json!({"op": "list"})), json!([]));
    assert_eq!(core.tick(100.0), 0);
}

#[test]
fn css_animations_start_on_the_first_frame() {
    let css =
        ".a { animation: spin 1s linear infinite; } @keyframes spin { to { rotate: 360deg; } }";
    let (mut core, id) = core_with(css, "a");
    core.tick(0.0);
    core.tick(250.0);
    assert_eq!(value(&mut core, id, "rotate"), "90deg");
}

fn list(css: &str, rows: u32, class: impl Fn(u32) -> u32) -> Core {
    let strings: Vec<String> = ["ul", "li", "class", "row", "box", "grow", "text", css]
        .map(str::to_owned)
        .to_vec();
    let mut words = vec![
        op::ADD_SHEET,
        1,
        7,
        op::CREATE_ELEMENT,
        2,
        0,
        op::INSERT,
        BODY,
        2,
        op::NONE,
    ];
    for row in 0..rows {
        let id = 3 + row * 2;
        words.extend([op::CREATE_ELEMENT, id, 1, op::SET_ATTR, id, 2, class(row)]);
        words.extend([op::CREATE_TEXT, id + 1, 6, op::INSERT, id, id + 1, op::NONE]);
        words.extend([op::INSERT, 2, id, op::NONE]);
    }
    let mut core = Core::new(Box::new(Ahem));
    core.set_env(Env {
        width: 390.0,
        height: 844.0,
        ..Env::default()
    });
    core.apply(&words, &strings).expect("ops apply");
    core.update();
    core
}

fn frame_cost(core: &mut Core) -> f64 {
    let frame = 1000.0 / 60.0;
    for i in 0..60 {
        core.tick(f64::from(i) * frame);
        let _ = core.take_changes();
    }
    let started = std::time::Instant::now();
    let frames = 600;
    for i in 60..60 + frames {
        core.tick(f64::from(i) * frame);
        let _ = core.take_changes();
    }
    started.elapsed().as_secs_f64() * 1e6 / f64::from(frames)
}

#[test]
#[ignore = "release-mode frame cost measurement"]
fn measure_frame_cost() {
    let transforms = ".row { height: 20px; } .box { width: 40px; height: 40px; animation: spin 1s linear infinite; } @keyframes spin { to { transform: rotate(360deg) translateX(10px); } }";
    let mut core = list(transforms, 250, |row| if row < 50 { 4 } else { 3 });
    let spin = frame_cost(&mut core);
    assert_ne!(value(&mut core, 3, "transform"), "none");
    let growing = ".row { height: 20px; } .grow { animation: grow 1s linear infinite alternate; } @keyframes grow { from { width: 100px; } to { width: 300px; } }";
    let mut core = list(growing, 200, |row| if row == 100 { 5 } else { 3 });
    let grow = frame_cost(&mut core);
    core.tick(11_250.0);
    assert!((width(&mut core, 203) - 250.0).abs() < 1.0);
    eprintln!("frame cost: 50 transforms {spin:.1} us, width on a list item {grow:.1} us");
}

#[test]
fn svg_geometry_properties_transition() {
    let (mut core, id) = core_with(
        r#".a { r: 10px; cx: 0px; rx: 2px; d: path("M 0 0 L 10 0"); transition: all 1s linear; }
           .b { r: 20px; cx: 40px; rx: 6px; d: path("M 0 0 L 20 10"); }"#,
        "a",
    );
    set_class(&mut core, id, "a b");
    core.tick(0.0);
    core.tick(250.0);
    assert_eq!(value(&mut core, id, "r"), "12.5px");
    assert_eq!(value(&mut core, id, "cx"), "10px");
    assert_eq!(value(&mut core, id, "rx"), "3px");
    assert_eq!(value(&mut core, id, "d"), r#"path("M 0 0 L 12.5 2.5")"#);
}

#[test]
fn a_scroll_during_a_transition_moves_scroll_timelines_and_leaves_time_to_the_frame() {
    let css = ".s { height: 100px; overflow-y: auto } \
               .a { width: 100px; height: 1000px; transition: width 1000ms linear; \
               animation: fade linear both; animation-timeline: scroll() } \
               .b { width: 200px } \
               @keyframes fade { from { opacity: 0 } to { opacity: 1 } }";
    let strings: Vec<String> = ["div", "class", "s", "a", css].map(str::to_owned).to_vec();
    let words = [
        op::ADD_SHEET,
        1,
        4,
        op::CREATE_ELEMENT,
        2,
        0,
        op::SET_ATTR,
        2,
        1,
        2,
        op::INSERT,
        BODY,
        2,
        op::NONE,
        op::CREATE_ELEMENT,
        3,
        0,
        op::SET_ATTR,
        3,
        1,
        3,
        op::INSERT,
        2,
        3,
        op::NONE,
    ];
    let mut core = Core::new(Box::new(Ahem));
    core.apply(&words, &strings).expect("ops apply");
    core.update();
    core.tick(0.0);
    set_class(&mut core, 3, "a b");
    core.tick(0.0);
    core.tick(500.0);
    assert!(close(f64::from(width(&mut core, 3)), 150.0));
    assert!(close(number(&mut core, 3, "opacity"), 0.0));
    assert!(core.set_scroll(2, 0.0, 450.0));
    let flags = core.tick_scrolled(900.0);
    assert_ne!(flags & nativium_core::ffi::SN_TICK_CHANGED, 0);
    core.update();
    assert!(close(f64::from(width(&mut core, 3)), 150.0));
    assert!(close(number(&mut core, 3, "opacity"), 0.5));
    core.tick(600.0);
    assert!(close(f64::from(width(&mut core, 3)), 160.0));
    core.tick(1500.0);
    assert!(core.set_scroll(2, 0.0, 900.0));
    core.tick_scrolled(1600.0);
    assert!(close(number(&mut core, 3, "opacity"), 1.0));
}
