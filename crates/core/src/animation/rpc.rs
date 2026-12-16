use serde_json::{Map, Value as Json, json};

use super::easing::Easing;
use super::timing::{Composite, Direction, Fill, Timing};
use super::{Animation, Engine, Event, Frame, Kind, PlayState};
use crate::timeline::{self, Axis, Edge, Scroller, Source};
use crate::tree::{HTML, NodeId, Tree};

fn number(value: f64) -> Json {
    if value.is_finite() {
        json!(value)
    } else if value > 0.0 {
        json!("Infinity")
    } else {
        json!("-Infinity")
    }
}

fn optional(value: Option<f64>) -> Json {
    value.map_or(Json::Null, number)
}

fn read_number(value: &Json) -> Option<f64> {
    match value {
        Json::Number(n) => n.as_f64(),
        Json::String(text) if text == "Infinity" => Some(f64::INFINITY),
        Json::String(text) if text == "-Infinity" => Some(f64::NEG_INFINITY),
        _ => None,
    }
}

fn finite(value: &Json, key: &str) -> Result<f64, String> {
    read_number(value).filter(|v| v.is_finite()).ok_or_else(|| {
        format!(
            "TypeError: Failed to read the '{key}' property from 'EffectTiming': The provided double value is non-finite."
        )
    })
}

fn enumerated<T>(
    value: &Json,
    key: &str,
    owner: &str,
    kind: &str,
    parse: impl Fn(&str) -> Option<T>,
) -> Result<T, String> {
    let text = value.as_str().unwrap_or_default();
    parse(text).ok_or_else(|| {
        format!(
            "TypeError: Failed to read the '{key}' property from '{owner}': The provided value '{text}' is not a valid enum value of type {kind}."
        )
    })
}

pub fn parse_easing(value: &Json) -> Result<Easing, String> {
    let text = value.as_str().unwrap_or_default();
    if text.is_empty() {
        return Err("TypeError: Easing may not be the empty string".to_owned());
    }
    Easing::parse(text)
        .ok_or_else(|| format!("TypeError: '{text}' is not a valid value for easing"))
}

pub fn parse_timing(json: &Json, mut timing: Timing) -> Result<Timing, String> {
    let Some(map) = json.as_object() else {
        return Ok(timing);
    };
    for (key, value) in map {
        match key.as_str() {
            "delay" => timing.delay = finite(value, key)?,
            "endDelay" => timing.end_delay = finite(value, key)?,
            "iterationStart" => {
                timing.iteration_start = finite(value, key)?;
                if timing.iteration_start < 0.0 {
                    return Err("TypeError: iterationStart must be non-negative".to_owned());
                }
            }
            "iterations" => {
                timing.iterations = read_number(value)
                    .filter(|v| !v.is_nan() && *v >= 0.0)
                    .ok_or("TypeError: iterationCount must be non-negative")?;
            }
            "duration" => {
                timing.duration = match value.as_str() {
                    Some("auto") => 0.0,
                    _ => read_number(value)
                        .filter(|v| !v.is_nan() && *v >= 0.0)
                        .ok_or("TypeError: duration must be non-negative or auto")?,
                };
            }
            "fill" => {
                timing.fill = enumerated(value, key, "EffectTiming", "FillMode", Fill::parse)?
            }
            "direction" => {
                timing.direction = enumerated(
                    value,
                    key,
                    "EffectTiming",
                    "PlaybackDirection",
                    Direction::parse,
                )?;
            }
            "easing" => timing.easing = parse_easing(value)?,
            _ => {}
        }
    }
    Ok(timing)
}

pub fn parse_frames(json: &Json) -> Result<Vec<Frame>, String> {
    let Some(list) = json.as_array() else {
        return Ok(Vec::new());
    };
    let mut frames = Vec::with_capacity(list.len());
    let mut previous = 0.0;
    for item in list {
        let offset = match item.get("offset") {
            None | Some(Json::Null) => None,
            Some(value) => {
                let offset = read_number(value)
                    .filter(|offset| (0.0..=1.0).contains(offset))
                    .ok_or("TypeError: Offsets must be null or in the range [0,1].")?;
                if offset < previous {
                    return Err(
                        "TypeError: Offsets must be monotonically non-decreasing.".to_owned()
                    );
                }
                previous = offset;
                Some(offset)
            }
        };
        let easing = match item.get("easing") {
            None | Some(Json::Null) => Easing::parse("linear").expect("linear"),
            Some(value) => parse_easing(value)?,
        };
        let values = item
            .get("values")
            .and_then(Json::as_object)
            .map(|values| {
                values
                    .iter()
                    .filter_map(|(name, value)| Some((name.clone(), value.as_str()?.to_owned())))
                    .collect()
            })
            .unwrap_or_default();
        frames.push(Frame {
            offset,
            easing_css: easing.css(),
            easing,
            composite: item
                .get("composite")
                .and_then(Json::as_str)
                .unwrap_or("auto")
                .to_owned(),
            values,
        });
    }
    Ok(frames)
}

fn timing_json(timing: &Timing) -> Json {
    json!({
        "delay": number(timing.delay),
        "endDelay": number(timing.end_delay),
        "fill": timing.fill.css(),
        "iterationStart": number(timing.iteration_start),
        "iterations": number(timing.iterations),
        "duration": number(timing.duration),
        "direction": timing.direction.css(),
        "easing": timing.easing.css(),
    })
}

fn specified_json(a: &Animation) -> Json {
    match a
        .scroll
        .as_ref()
        .and_then(|scroll| scroll.specified.as_ref())
    {
        Some((timing, is_auto)) => {
            let mut out = timing_json(timing);
            if *is_auto {
                out["duration"] = json!("auto");
            }
            out
        }
        None => timing_json(&a.timing),
    }
}

fn parse_axis(json: &Json) -> Result<Axis, ()> {
    match json.as_str() {
        None => Ok(Axis::Block),
        Some(word) => Axis::parse(word).ok_or(()),
    }
}

fn parse_timeline(json: &Json, tree: &Tree) -> Result<Option<Source>, ()> {
    let Some(map) = json.as_object() else {
        return Ok(None);
    };
    let node = |key: &str| {
        map.get(key)
            .and_then(Json::as_u64)
            .and_then(|id| u32::try_from(id).ok())
            .filter(|&id| tree.element(id).is_some())
    };
    let axis = parse_axis(&map["axis"])?;
    match map.get("type").and_then(Json::as_str) {
        Some("scroll") => {
            Ok(Some(node("source").map_or(Source::None, |id| {
                Source::Scroll(Scroller::Node(id), axis)
            })))
        }
        Some("view") => {
            let inset = match map.get("inset").and_then(Json::as_str) {
                None => [None, None],
                Some(text) => timeline::read_inset(text).ok_or(())?,
            };
            Ok(Some(node("subject").map_or(Source::None, |id| {
                Source::ViewOf(id, axis, inset)
            })))
        }
        _ => Ok(None),
    }
}

fn parse_range(json: &Json) -> Result<Edge, ()> {
    match json.as_str() {
        None => Ok(Edge {
            range: None,
            offset: None,
        }),
        Some(text) => timeline::parse_edge(text).ok_or(()),
    }
}

fn kind_name(a: &Animation) -> &'static str {
    match a.kind {
        Kind::Script | Kind::Smil => "script",
        Kind::Css { .. } => "css-animation",
        Kind::Transition(_) => "css-transition",
    }
}

impl Engine {
    pub fn state(&self, a: &Animation) -> Json {
        let now = self.time();
        let sample = a.sample(now);
        let in_effect = sample.and_then(|s| s.transformed).is_some();
        json!({
            "id": a.id,
            "kind": kind_name(a),
            "name": a.name(),
            "target": a.target,
            "playState": a.play_state(now).css(),
            "pending": a.pending != super::Pending::None,
            "currentTime": optional(a.current_time(now)),
            "startTime": optional(a.start_time),
            "playbackRate": number(a.rate),
            "replaceState": if a.removed { "removed" } else if a.persisted { "persisted" } else { "active" },
            "timing": specified_json(a),
            "composite": a.composite.css(),
            "timeline": if a.scroll.is_some() { "scroll" } else { "document" },
            "range": a.scroll.as_ref().and_then(|scroll| scroll.progress).map_or(Json::Null, |progress| json!([progress.start, progress.span])),
            "computed": {
                "duration": number(a.timing.duration),
                "activeDuration": number(a.timing.active_duration()),
                "endTime": number(a.end()),
                "localTime": optional(a.current_time(now)),
                "progress": optional(sample.and_then(|s| s.progress)),
                "currentIteration": optional(if in_effect { sample.and_then(|s| s.iteration) } else { None }),
            },
        })
    }

    fn frames_json(&self, a: &Animation) -> Json {
        if let Kind::Transition(transition) = &a.kind {
            return json!([
                {"offset": 0.0, "computedOffset": 0.0, "easing": transition.easing.css(), "composite": "auto", "values": {}},
                {"offset": 1.0, "computedOffset": 1.0, "easing": "linear", "composite": "auto", "values": {}},
            ]);
        }
        let offsets = super::spaced(&a.frames);
        Json::Array(
            a.frames
                .iter()
                .zip(offsets)
                .map(|(frame, computed)| {
                    let values: Map<String, Json> = frame
                        .values
                        .iter()
                        .map(|(name, value)| (name.clone(), json!(value)))
                        .collect();
                    json!({
                        "offset": frame.offset,
                        "computedOffset": computed,
                        "easing": frame.easing_css,
                        "composite": frame.composite,
                        "values": values,
                    })
                })
                .collect(),
        )
    }

    fn relevant(&self, a: &Animation) -> bool {
        let now = self.time();
        if a.removed || a.target.is_none() || matches!(a.kind, Kind::Smil) {
            return false;
        }
        match a.play_state(now) {
            PlayState::Idle => false,
            PlayState::Finished => a.sample(now).and_then(|s| s.transformed).is_some(),
            _ => true,
        }
    }

    fn list(&self, tree: &Tree, scope: Option<NodeId>, subtree: bool) -> Json {
        let mut order: Vec<NodeId> = Vec::new();
        let mut stack = vec![HTML];
        while let Some(id) = stack.pop() {
            if tree.get(id).is_none() {
                continue;
            }
            order.push(id);
            let children: Vec<NodeId> = tree.element_children(id).collect();
            stack.extend(children.into_iter().rev());
        }
        let position = |id: NodeId| order.iter().position(|&n| n == id).unwrap_or(usize::MAX);
        let within = |target: NodeId| match scope {
            None => true,
            Some(scope) if !subtree => target == scope,
            Some(scope) => std::iter::successors(Some(target), |&id| {
                tree.get(id).and_then(|node| node.parent)
            })
            .any(|id| id == scope),
        };
        let mut found: Vec<(u8, usize, u64, &Animation)> = self
            .animations
            .iter()
            .filter(|a| self.relevant(a) && a.target.is_some_and(within))
            .map(|a| {
                let at = a.target.map_or(usize::MAX, |target| {
                    crate::view_transition::transition_rank(tree, target)
                        .map_or_else(|| position(target), |(_, rank, _)| order.len() + rank)
                });
                match a.kind {
                    Kind::Transition(_) => (0, at, a.sequence, a),
                    Kind::Css { index, .. } => (1, at, index as u64, a),
                    Kind::Script | Kind::Smil => (2, 0, a.sequence, a),
                }
            })
            .collect();
        found.sort_by_key(|(class, at, key, _)| (*class, *at, *key));
        Json::Array(
            found
                .into_iter()
                .map(|(_, _, _, a)| {
                    let mut state = self.state(a);
                    if let Some((label, _, scope)) = a
                        .target
                        .and_then(|target| crate::view_transition::transition_rank(tree, target))
                    {
                        state["pseudo"] = json!(label);
                        state["target"] = json!(scope);
                    }
                    state
                })
                .collect(),
        )
    }

    fn event_json(event: &Event) -> Json {
        json!({
            "id": event.id,
            "type": event.kind,
            "target": event.target,
            "name": event.name,
            "elapsedTime": event.elapsed,
            "currentTime": optional(event.current_time),
            "timelineTime": event.timeline_time,
        })
    }

    pub fn request(&mut self, request: &Json, tree: &Tree) -> Json {
        let op = request.get("op").and_then(Json::as_str).unwrap_or("");
        let target = request
            .get("target")
            .and_then(Json::as_u64)
            .and_then(|id| u32::try_from(id).ok())
            .filter(|&id| tree.element(id).is_some());
        match op {
            "animate" => {
                let timing = match parse_timing(&request["timing"], Timing::default()) {
                    Ok(timing) => timing,
                    Err(error) => return json!({"error": error}),
                };
                let frames = match parse_frames(&request["frames"]) {
                    Ok(frames) => frames,
                    Err(error) => return json!({"error": error}),
                };
                let composite = match request.get("composite") {
                    None | Some(Json::Null) => Composite::Replace,
                    Some(value) => match enumerated(
                        value,
                        "composite",
                        "KeyframeEffectOptions",
                        "CompositeOperation",
                        Composite::parse,
                    ) {
                        Ok(composite) => composite,
                        Err(error) => return json!({"error": error}),
                    },
                };
                let Ok(source) = parse_timeline(&request["timeline"], tree) else {
                    return json!({"error": "TypeError: Failed to read the 'timeline' property from 'KeyframeAnimationOptions': Failed to convert value to 'AnimationTimeline'."});
                };
                let (start, end) = match (
                    parse_range(&request["rangeStart"]),
                    parse_range(&request["rangeEnd"]),
                ) {
                    (Ok(start), Ok(end)) => (start, end),
                    _ => {
                        return json!({"error": "TypeError: Animation range must be a name <length-percent> pair"});
                    }
                };
                let play = request.get("play").and_then(Json::as_bool).unwrap_or(true);
                let id = self.animate(target, timing.clone(), frames, false);
                let i = self.index(id).expect("created");
                if request.get("smil").and_then(Json::as_bool) == Some(true) {
                    self.animations[i].kind = Kind::Smil;
                }
                self.set_composite(i, composite);
                if let Some(source) = source {
                    let is_auto = request["timing"]
                        .get("duration")
                        .is_none_or(|duration| duration.as_str() == Some("auto"));
                    self.attach_timeline(i, source, start, end, timing, is_auto);
                }
                if play {
                    let _ = self.play(i, true);
                }
                self.state(&self.animations[i])
            }
            "list" => self.list(
                tree,
                target,
                request
                    .get("subtree")
                    .and_then(Json::as_bool)
                    .unwrap_or(false),
            ),
            "events" => Json::Array(self.take_events().iter().map(Self::event_json).collect()),
            "clock" => {
                self.freeze(
                    request.get("time").and_then(read_number),
                    request.get("offset").and_then(read_number).unwrap_or(0.0),
                );
                json!({"now": self.time()})
            }
            "time" => {
                if let Some(raw) = request.get("raw").and_then(read_number) {
                    self.catch_up(raw);
                }
                json!({"now": self.time()})
            }
            "validate" => match parse_timing(&request["timing"], Timing::default())
                .and_then(|_| parse_frames(&request["frames"]))
            {
                Ok(_) => Json::Null,
                Err(error) => json!({"error": error}),
            },
            _ => {
                let Some(i) = request
                    .get("id")
                    .and_then(Json::as_u64)
                    .and_then(|id| self.index(u32::try_from(id).ok()?))
                else {
                    return Json::Null;
                };
                let value = request.get("value").unwrap_or(&Json::Null);
                let result: Result<(), String> = match op {
                    "play" => self.play(i, true).map_err(str::to_owned),
                    "pause" => self.pause(i).map_err(str::to_owned),
                    "reverse" => self.reverse(i).map_err(str::to_owned),
                    "finish" => self.finish(i).map_err(str::to_owned),
                    "cancel" => {
                        self.cancel(i);
                        if matches!(self.animations[i].kind, Kind::Smil) {
                            self.remove_animation(i);
                            return Json::Null;
                        }
                        Ok(())
                    }
                    "persist" => {
                        self.animations[i].persisted = true;
                        self.animations[i].removed = false;
                        Ok(())
                    }
                    "currentTime" => self.seek(i, read_number(value)).map_err(str::to_owned),
                    "startTime" => {
                        self.set_start_time(i, read_number(value));
                        Ok(())
                    }
                    "playbackRate" => {
                        self.set_rate(i, read_number(value).unwrap_or(1.0));
                        Ok(())
                    }
                    "updatePlaybackRate" => {
                        self.update_rate(i, read_number(value).unwrap_or(1.0));
                        Ok(())
                    }
                    "timing" => {
                        let scroll = self.animations[i].scroll.as_mut();
                        let specified = scroll.and_then(|scroll| scroll.specified.as_mut());
                        let base = match specified {
                            Some((timing, is_auto)) => {
                                if let Some(duration) = value.get("duration") {
                                    *is_auto = duration.as_str() == Some("auto");
                                }
                                timing.clone()
                            }
                            None => self.animations[i].timing.clone(),
                        };
                        parse_timing(value, base).map(|timing| self.set_timing(i, timing))
                    }
                    "frames" => parse_frames(value).map(|frames| self.set_frames(i, frames)),
                    "composite" => enumerated(
                        value,
                        "composite",
                        "KeyframeEffectOptions",
                        "CompositeOperation",
                        Composite::parse,
                    )
                    .map(|composite| self.set_composite(i, composite)),
                    "keyframes" => return self.frames_json(&self.animations[i]),
                    "detach" => {
                        self.detach_effect(i);
                        Ok(())
                    }
                    "release" => {
                        if self.animations[i].play_state(self.time()) == PlayState::Idle {
                            self.remove_animation(i);
                        }
                        return Json::Null;
                    }
                    _ => Ok(()),
                };
                match result {
                    Ok(()) => self.state(&self.animations[i]),
                    Err(error) => json!({"error": error}),
                }
            }
        }
    }
}
