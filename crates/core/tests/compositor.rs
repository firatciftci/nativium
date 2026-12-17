use nativium_core::compositor::Track;
use nativium_core::style::Env;
use nativium_core::text::Ahem;
use nativium_core::tree::BODY;
use nativium_core::{Core, op};
use serde_json::{Value, json};

fn core_with(css: &str) -> (Core, u32) {
    let strings: Vec<String> = ["div", "class", "a", css].map(str::to_owned).to_vec();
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

fn request(core: &mut Core, body: Value) -> Value {
    serde_json::from_str(&core.animation_request(&body.to_string())).expect("json")
}

fn first_animation(core: &mut Core) -> u64 {
    request(core, json!({"op": "list"}))[0]["id"]
        .as_u64()
        .expect("animation")
}

fn started(css: &str) -> (Core, u32) {
    let (mut core, id) = core_with(css);
    core.tick(1000.0);
    core.tick(1000.0);
    (core, id)
}

fn at(track: &Track, time: f64, component: usize) -> f32 {
    let stride = track.stride();
    let phase = ((time - track.begin) / track.period).rem_euclid(1.0) as f32;
    let index = track
        .times
        .windows(2)
        .position(|pair| pair[0] <= phase && phase <= pair[1])
        .expect("inside the period");
    let (a, b) = (track.times[index], track.times[index + 1]);
    let from = track.values[index * stride + component];
    let to = track.values[(index + 1) * stride + component];
    if b == a {
        to
    } else {
        from + (to - from) * (phase - a) / (b - a)
    }
}

fn close(a: f32, b: f32) -> bool {
    (a - b).abs() < 0.05
}

const SLIDE: &str = "@keyframes slide { from { transform: translateX(0px) } to { transform: translateX(100px) } } .a { width: 10px; height: 10px; animation: slide 1s linear infinite; }";

#[test]
fn transform_animations_export_one_period_on_the_host_clock() {
    let (mut core, id) = started(SLIDE);
    let tracks = core.compositor();
    assert_eq!(tracks.len(), 1);
    let track = &tracks[0];
    assert_eq!((track.node, track.property), (id, 0));
    assert_eq!(track.begin, 1000.0);
    assert_eq!(track.period, 1000.0);
    assert!(track.repeat.is_infinite());
    assert!(track.after.is_empty());
    assert!(close(at(track, 1250.0, 6), 25.0));
    assert!(close(at(track, 3750.0, 6), 75.0));
    assert!(close(*track.values.last().expect("values"), 1.0));
    assert!(close(track.values[track.values.len() - 3], 100.0));
    assert_eq!(core.compositor(), Vec::new());
    core.tick(1400.0);
    assert_eq!(core.compositor(), Vec::new());
}

#[test]
fn only_transform_and_opacity_effects_composite() {
    let (mut core, _) = started(
        "@keyframes pop { to { transform: scale(2); opacity: 0 } } .a { animation: pop 1s; }",
    );
    let properties: Vec<u8> = core
        .compositor()
        .iter()
        .map(|track| track.property)
        .collect();
    assert_eq!(properties, vec![0, 1]);
    let (mut core, _) = started(
        "@keyframes mixed { to { transform: scale(2); color: red } } .a { animation: mixed 1s; }",
    );
    assert_eq!(core.compositor(), Vec::new());
    let (mut core, _) =
        started("@keyframes grow { to { width: 50px } } .a { width: 10px; animation: grow 1s; }");
    assert_eq!(core.compositor(), Vec::new());
}

#[test]
fn transforms_inside_3d_contexts_stay_on_the_core() {
    let (mut core, _) = started(
        "@keyframes pop { to { transform: rotateY(40deg); opacity: 0 } } body { transform-style: preserve-3d; } .a { animation: pop 1s; }",
    );
    let properties: Vec<u8> = core
        .compositor()
        .iter()
        .map(|track| track.property)
        .collect();
    assert_eq!(properties, vec![1]);
}

#[test]
fn finite_animations_carry_before_and_after_values() {
    let (mut core, _) = started(
        "@keyframes fade { from { opacity: 0.2 } to { opacity: 0.8 } } .a { opacity: 0.5; animation: fade 400ms linear 200ms 2 alternate; }",
    );
    let tracks = core.compositor();
    let track = &tracks[0];
    assert_eq!(track.property, 1);
    assert_eq!(track.begin, 1200.0);
    assert_eq!(track.period, 800.0);
    assert_eq!(track.repeat, 1.0);
    assert_eq!(track.before, vec![0.5]);
    assert_eq!(track.after, vec![0.5]);
    assert!(close(at(track, 1400.0, 0), 0.5));
    assert!(close(at(track, 1700.0, 0), 0.65));
}

#[test]
fn steps_keep_their_jumps() {
    let (mut core, _) = started(
        "@keyframes tick { to { opacity: 0 } } .a { animation: tick 1s steps(4) infinite; }",
    );
    let tracks = core.compositor();
    let track = &tracks[0];
    let mut jumps: Vec<f32> = Vec::new();
    for pair in track.times.windows(2) {
        if pair[0] == pair[1] && !jumps.contains(&pair[0]) {
            jumps.push(pair[0]);
        }
    }
    assert_eq!(jumps.len(), 3);
    for (jump, expected) in jumps.iter().zip([0.25, 0.5, 0.75]) {
        assert!((jump - expected).abs() < 1e-5);
    }
    assert!(close(at(track, 1100.0, 0), 1.0));
    assert!(close(at(track, 1300.0, 0), 0.75));
    assert!(close(at(track, 1999.0, 0), 0.25));
}

#[test]
fn pausing_seeking_and_canceling_resync_the_host() {
    let (mut core, id) = started(SLIDE);
    core.compositor();
    let animation = first_animation(&mut core);
    request(&mut core, json!({"op": "pause", "id": animation}));
    let removed = core.compositor();
    assert_eq!(removed.len(), 1);
    assert!(removed[0].is_removal());
    core.tick(1300.0);
    assert_eq!(core.compositor(), Vec::new());
    request(&mut core, json!({"op": "play", "id": animation}));
    core.tick(1500.0);
    let resumed = core.compositor();
    assert!(close(at(&resumed[0], 1500.0, 6), 30.0));
    request(
        &mut core,
        json!({"op": "currentTime", "id": animation, "value": 900}),
    );
    let seeked = core.compositor();
    assert!(close(at(&seeked[0], 1500.0, 6), 90.0));
    request(
        &mut core,
        json!({"op": "playbackRate", "id": animation, "value": 2}),
    );
    let faster = core.compositor();
    assert_eq!(faster[0].period, 500.0);
    assert!(close(at(&faster[0], 1500.0, 6), 90.0));
    assert!(close(at(&faster[0], 1525.0, 6), 95.0));
    request(&mut core, json!({"op": "cancel", "id": animation}));
    let canceled = core.compositor();
    assert_eq!(canceled.len(), 1);
    assert!(canceled[0].is_removal());
    assert_eq!(canceled[0].node, id);
}

#[test]
fn frozen_clocks_keep_animations_on_the_core() {
    let (mut core, _) = started(SLIDE);
    assert_eq!(core.compositor().len(), 1);
    request(&mut core, json!({"op": "clock", "time": 1500}));
    assert!(core.compositor()[0].is_removal());
    request(&mut core, json!({"op": "clock", "offset": 250}));
    core.tick(1600.0);
    let track = &core.compositor()[0];
    assert_eq!(track.begin, 750.0);
}

#[test]
fn style_changes_mid_flight_resample_from_the_new_base() {
    let (mut core, id) = started(
        "@keyframes lift { to { transform: translateY(-40px) } } .a { animation: lift 1s linear; } .b { transform: translateY(10px); }",
    );
    let first = core.compositor();
    assert!(close(at(&first[0], 1500.0, 7), -20.0));
    let strings = vec!["class".to_owned(), "a b".to_owned()];
    core.apply(&[op::SET_ATTR, id, 0, 1], &strings)
        .expect("set class");
    core.tick(1100.0);
    let second = core.compositor();
    assert!(close(at(&second[0], 1500.0, 7), -15.0));
    assert_eq!(
        second[0].before,
        vec![1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 10.0, 1.0]
    );
}

#[test]
fn animated_opacity_and_transform_create_stacking_contexts() {
    let (mut core, id) = started(
        "@keyframes pulse { from { opacity: 1 } to { opacity: 1 } } .a { animation: pulse 1s; }",
    );
    core.update();
    let node = core.render_node(id).expect("rendered").clone();
    assert!(core.layer(&node).stacking);
    core.tick(2500.0);
    core.update();
    let node = core.render_node(id).expect("rendered").clone();
    assert!(!core.layer(&node).stacking);
}

#[test]
fn scroll_driven_animations_follow_the_scroll_as_time_passes() {
    let css = ".s { position: relative; height: 160px; overflow-y: auto; } .f { height: 800px; } .a { position: absolute; top: 0; width: 40px; height: 40px; animation: c linear both; animation-timeline: scroll(); } @keyframes c { to { transform: translateY(640px) } }";
    let strings: Vec<String> = ["div", "class", "s", "f", "a", css]
        .map(str::to_owned)
        .to_vec();
    let words = [
        op::ADD_SHEET,
        1,
        5,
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
        op::CREATE_ELEMENT,
        4,
        0,
        op::SET_ATTR,
        4,
        1,
        4,
        op::INSERT,
        2,
        4,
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
    core.tick(100.0);
    for (time, offset, expected) in [
        (1000.0, 40.0, "matrix(1, 0, 0, 1, 0, 40)"),
        (2000.0, 640.0, "matrix(1, 0, 0, 1, 0, 640)"),
        (3000.0, 320.0, "matrix(1, 0, 0, 1, 0, 320)"),
    ] {
        core.set_scroll(2, 0.0, offset);
        core.tick(time);
        assert_eq!(core.css_value(4, "transform").as_deref(), Some(expected));
    }
}

#[test]
fn a_scroll_driven_animation_past_its_range_restyles_nothing_as_the_scroll_moves() {
    let css = ".s { height: 160px; overflow-y: auto; } .a { height: 800px; animation: c linear both; animation-timeline: scroll(); animation-range: 0 100px; } @keyframes c { to { opacity: 0 } }";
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
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        ..Env::default()
    });
    core.apply(&words, &strings).expect("ops apply");
    core.update();
    core.tick(100.0);
    core.set_scroll(2, 0.0, 50.0);
    core.tick(200.0);
    assert_eq!(core.css_value(3, "opacity").as_deref(), Some("0.5"));
    core.set_scroll(2, 0.0, 200.0);
    core.tick(300.0);
    assert_eq!(core.css_value(3, "opacity").as_deref(), Some("0"));
    core.take_stats();
    for (time, offset) in [(400.0, 300.0), (500.0, 400.0), (600.0, 500.0)] {
        core.set_scroll(2, 0.0, offset);
        core.tick(time);
        assert_eq!(core.css_value(3, "opacity").as_deref(), Some("0"));
    }
    assert_eq!(core.take_stats().restyled, 0);
}

#[test]
fn animations_the_host_plays_restyle_nothing_until_read() {
    let (mut core, id) = started(SLIDE);
    assert!(core.animating());
    assert_eq!(core.next_due(), None);
    assert_eq!(core.compositor().len(), 1);
    request(&mut core, json!({"op": "events"}));
    assert!(!core.animating());
    assert_eq!(core.next_due(), Some(2000.0));
    core.take_changes();
    core.take_stats();
    for time in [1100.0, 1200.0, 1300.0] {
        core.tick(time);
        core.take_changes();
    }
    assert_eq!(core.take_stats().restyled, 0);
    core.observe(1450.0);
    assert_eq!(
        core.css_value(id, "transform").as_deref(),
        Some("matrix(1, 0, 0, 1, 45, 0)")
    );
    core.tick(2001.0);
    assert_eq!(core.next_due(), Some(3000.0));
}

#[test]
fn a_task_before_the_clock_offset_is_set_leaves_the_timeline_running() {
    let (mut core, _) = core_with("");
    core.observe(5000.0);
    request(&mut core, json!({"op": "clock", "offset": -4000.0}));
    core.tick(5100.0);
    assert_eq!(request(&mut core, json!({"op": "time"}))["now"], 1100.0);
}

#[test]
fn filtered_elements_keep_their_animations_on_the_core() {
    let (mut core, _) = started(&format!("{SLIDE} .a {{ filter: blur(1px) }}"));
    assert_eq!(core.compositor(), Vec::new());
    assert!(core.animating());
}

#[test]
fn scroll_driven_transforms_export_a_track_on_the_scroller_offset() {
    let css = ".s { position: relative; height: 160px; overflow-y: auto; } .f { height: 800px; } .a { position: absolute; top: 0; width: 40px; height: 40px; animation: c linear both; animation-timeline: scroll(); } @keyframes c { to { transform: translateY(640px) } }";
    let strings: Vec<String> = ["div", "class", "s", "f", "a", css]
        .map(str::to_owned)
        .to_vec();
    let mut words = vec![op::ADD_SHEET, 1, 5];
    for (id, class, parent) in [(2, 2, BODY), (3, 3, 2), (4, 4, 2)] {
        words.extend([
            op::CREATE_ELEMENT,
            id,
            0,
            op::SET_ATTR,
            id,
            1,
            class,
            op::INSERT,
            parent,
            id,
            op::NONE,
        ]);
    }
    let mut core = Core::new(Box::new(Ahem));
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        ..Env::default()
    });
    core.apply(&words, &strings).expect("ops apply");
    core.update();
    core.tick(100.0);
    core.set_scroll(2, 0.0, 40.0);
    core.tick(200.0);
    let tracks = core.compositor();
    let track = tracks
        .iter()
        .find(|track| track.node == 4)
        .expect("a scroll track");
    assert_eq!((track.scroller, track.vertical), (2, true));
    assert_eq!(track.period, 640.0);
    for (time, offset) in [(300.0, 320.0f32), (400.0, 600.0), (500.0, 100.0)] {
        core.set_scroll(2, 0.0, offset);
        core.tick(time);
        assert_eq!(
            core.css_value(4, "transform"),
            Some(format!("matrix(1, 0, 0, 1, 0, {offset})"))
        );
        assert!(close(at(track, f64::from(offset), 7), offset), "{offset}");
    }
    assert!(core.compositor().is_empty());
}
