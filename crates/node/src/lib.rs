pub mod audio;
pub mod recorder;
#[cfg(feature = "wasm")]
pub mod wasm;

use napi::bindgen_prelude::{Buffer, Float64Array, Function, Result, Uint32Array};
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi_derive::napi;
use nativium_core::ports;
use nativium_core::style::{Env, Profile, supports_declaration};
use nativium_core::text::Ahem;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock};

#[cfg(not(windows))]
pub mod v8;

fn owners() -> MutexGuard<'static, HashMap<usize, u32>> {
    static OWNERS: OnceLock<Mutex<HashMap<usize, u32>>> = OnceLock::new();
    OWNERS
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub(crate) fn owner(env: &napi::Env) -> Result<u32> {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let key = env.raw() as usize;
    if let Some(owner) = owners().get(&key).copied() {
        return Ok(owner);
    }
    let owner = NEXT.fetch_add(1, Ordering::Relaxed) + 1;
    owners().insert(key, owner);
    env.add_env_cleanup_hook((key, owner), |(key, owner)| {
        owners().remove(&key);
        nativium_recorder::release_owner(owner);
        nativium_audio::release_owner(owner);
        nativium_core::tracks::sn_tracks_release_owner(owner);
    })?;
    Ok(owner)
}

#[napi(object)]
pub struct RenderNode {
    pub id: u32,
    pub parent: Option<u32>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub text: Option<String>,
}

#[napi(object)]
pub struct ReplacedImage {
    pub node: u32,
    pub url: String,
}

#[napi(object)]
pub struct FontSource {
    pub url: String,
    pub local: bool,
    pub format: String,
}

#[napi(object)]
pub struct FontFace {
    pub family: String,
    pub sources: Vec<FontSource>,
    pub weight: Vec<f64>,
    pub style: String,
    pub oblique: Vec<f64>,
    pub stretch: Vec<f64>,
    pub ranges: Vec<Vec<u32>>,
    pub display: String,
}

#[napi(object)]
pub struct Viewport {
    pub width: f64,
    pub height: f64,
    pub font_scale: Option<f64>,
    pub dark: Option<bool>,
    pub safe_area: Option<Vec<f64>>,
    pub reduced_motion: Option<bool>,
    pub more_contrast: Option<bool>,
    pub reduced_transparency: Option<bool>,
    pub inverted_colors: Option<bool>,
    pub high_dynamic_range: Option<bool>,
    pub any_hover: Option<bool>,
    pub any_fine_pointer: Option<bool>,
    pub scale: Option<f64>,
    pub profile: Option<String>,
}

#[napi(object)]
pub struct SvgCommand {
    pub kind: String,
    pub node: Option<u32>,
    pub transform: Vec<f64>,
    pub bounds: Option<Vec<f64>>,
    pub verbs: Vec<u32>,
    pub points: Vec<f64>,
    pub paint: Option<String>,
    pub width: Option<f64>,
    pub dashes: Vec<f64>,
    pub opacity: Option<f64>,
    pub clips: u32,
}

#[napi(object)]
pub struct Svg {
    pub key: String,
    pub commands: Vec<SvgCommand>,
}

fn svg_command(
    list: &nativium_core::vector::DisplayList,
    command: &nativium_core::vector::Command,
) -> SvgCommand {
    use nativium_core::vector::{Command, span};
    let floats = |values: &[f32]| values.iter().copied().map(f64::from).collect::<Vec<f64>>();
    let mut out = SvgCommand {
        kind: "pop".to_owned(),
        node: None,
        transform: Vec::new(),
        bounds: None,
        verbs: Vec::new(),
        points: Vec::new(),
        paint: None,
        width: None,
        dashes: Vec::new(),
        opacity: None,
        clips: 0,
    };
    let (shape, paint) = match command {
        Command::Fill { node, shape, paint } => {
            out.kind = "fill".to_owned();
            out.node = Some(*node);
            (shape, paint)
        }
        Command::Stroke {
            node,
            shape,
            paint,
            stroke,
        } => {
            out.kind = "stroke".to_owned();
            out.node = Some(*node);
            out.width = Some(f64::from(stroke.width));
            out.dashes = floats(&list.dashes[span(stroke.dashes)]);
            (shape, paint)
        }
        Command::Push { opacity, clips } => {
            out.kind = "push".to_owned();
            out.opacity = Some(f64::from(*opacity));
            out.clips = u32::try_from(clips.1).unwrap_or(u32::MAX);
            return out;
        }
        Command::Group { effect, .. } => {
            out.kind = "push".to_owned();
            out.opacity = Some(f64::from(effect.opacity));
            out.clips = u32::try_from(effect.clips.len()).unwrap_or(u32::MAX);
            return out;
        }
        Command::Foreign { .. } => {
            out.kind = "foreign".to_owned();
            return out;
        }
        Command::Pop | Command::End => return out,
        Command::Image { node, rect, .. } => {
            out.kind = "image".to_owned();
            out.node = Some(*node);
            out.bounds = Some(floats(rect));
            return out;
        }
        Command::Picture {
            node,
            rect,
            transform,
            ..
        } => {
            out.kind = "picture".to_owned();
            out.node = Some(*node);
            out.transform = floats(transform);
            out.bounds = Some(floats(rect));
            return out;
        }
        Command::Text {
            node,
            run,
            transform,
            fill,
            ..
        } => {
            out.kind = "text".to_owned();
            out.node = Some(*node);
            out.transform = floats(transform);
            out.bounds = Some(floats(&list.runs[*run].cells()));
            out.paint = fill.as_ref().map(css);
            return out;
        }
        Command::Shape { node, shape, .. } => {
            out.kind = "shape".to_owned();
            out.node = Some(*node);
            out.transform = floats(&shape.transform);
            out.bounds = list.bounds(shape).map(|bounds| floats(&bounds));
            return out;
        }
    };
    out.transform = floats(&shape.transform);
    out.bounds = list.bounds(shape).map(|bounds| floats(&bounds));
    out.verbs = list.verbs(shape).iter().copied().map(u32::from).collect();
    out.points = floats(list.points(shape));
    out.paint = Some(css(paint));
    out
}

fn css(paint: &nativium_core::vector::Paint) -> String {
    use nativium_core::vector::Paint;
    match paint {
        Paint::Color(color) => color.to_css(),
        Paint::Linear { .. } => "linear-gradient".to_owned(),
        Paint::Radial { .. } => "radial-gradient".to_owned(),
        Paint::Pattern { .. } => "pattern".to_owned(),
    }
}

#[napi(object)]
pub struct PageMargin {
    pub page: u32,
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub baseline: f64,
    pub size: f64,
}

#[napi(object)]
pub struct Painted {
    pub pixels: Buffer,
    pub glyph_edges: Buffer,
}

#[napi(object)]
pub struct Stats {
    pub restyled: u32,
    pub built: u32,
    pub laid_out: u32,
    pub measured: u32,
    pub reused: u32,
    pub placed: u32,
    pub full: u32,
    pub accessible: u32,
    pub sent: u32,
}

#[napi]
pub struct Core {
    inner: nativium_core::Core,
    frames: nativium_core::ffi::Frames,
    committed: nativium_core::ffi::Committed,
    wanted: Vec<String>,
}

#[napi]
impl Core {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self {
            inner: nativium_core::Core::new(Box::new(Ahem)),
            frames: nativium_core::ffi::Frames::default(),
            committed: nativium_core::ffi::Committed::default(),
            wanted: Vec::new(),
        }
    }

    #[allow(clippy::type_complexity)]
    #[napi]
    pub fn set_view_measure(
        &mut self,
        env: napi::Env,
        measure: Option<
            Function<
                napi::bindgen_prelude::FnArgs<(u32, f64, f64, f64, f64, f64)>,
                Option<Vec<f64>>,
            >,
        >,
    ) -> napi::Result<()> {
        self.inner.enter();
        let measure = measure.map(|measure| measure.create_ref()).transpose()?;
        let raw = env.raw() as usize;
        self.inner
            .set_view_measure(measure.map(|measure| -> nativium_core::ViewMeasure {
                Box::new(move |node, known, available, font_size| {
                    let env = napi::Env::from_raw(raw as napi::sys::napi_env);
                    let size = measure
                        .borrow_back(&env)
                        .and_then(|measure| {
                            measure.call(
                                (
                                    node,
                                    known[0].map_or(-1.0, f64::from),
                                    known[1].map_or(-1.0, f64::from),
                                    f64::from(available[0]),
                                    f64::from(available[1]),
                                    f64::from(font_size),
                                )
                                    .into(),
                            )
                        })
                        .ok()
                        .flatten()?;
                    Some([*size.first()? as f32, *size.get(1)? as f32])
                })
            }));
        Ok(())
    }

    #[napi]
    pub fn apply(&mut self, words: Uint32Array, strings: Vec<String>) -> bool {
        self.inner.enter();
        self.inner.apply(&words, &strings).is_ok()
    }

    #[napi]
    pub fn set_viewport(&mut self, viewport: Viewport) {
        self.inner.enter();
        self.inner.set_env(Env {
            width: viewport.width as f32,
            height: viewport.height as f32,
            font_scale: viewport.font_scale.unwrap_or(1.0) as f32,
            dark: viewport.dark.unwrap_or(false),
            reduced_motion: viewport.reduced_motion.unwrap_or(false),
            more_contrast: viewport.more_contrast.unwrap_or(false),
            reduced_transparency: viewport.reduced_transparency.unwrap_or(false),
            inverted_colors: viewport.inverted_colors.unwrap_or(false),
            high_dynamic_range: viewport.high_dynamic_range.unwrap_or(false),
            any_hover: viewport.any_hover.unwrap_or(false),
            any_fine_pointer: viewport.any_fine_pointer.unwrap_or(false),
            scale: viewport.scale.unwrap_or(3.0) as f32,
            profile: if viewport.profile.as_deref() == Some("ios") {
                Profile::Ios
            } else {
                Profile::Android
            },
            safe_area: viewport.safe_area.map_or([0.0; 4], |sides| {
                std::array::from_fn(|i| sides.get(i).copied().unwrap_or(0.0) as f32)
            }),
            ..self.inner.env()
        });
    }

    #[napi]
    pub fn begin_print(&mut self, width: f64, height: f64, margins: Vec<f64>, scope: Option<u32>) {
        self.inner.enter();
        self.inner.begin_print(
            nativium_core::page::Paper {
                size: [width as f32, height as f32],
                margins: std::array::from_fn(|i| margins.get(i).copied().unwrap_or(0.0) as f32),
            },
            scope,
        );
    }

    #[napi]
    pub fn print_root(&self) -> Option<Vec<f64>> {
        self.inner.enter();
        self.inner
            .print_root()
            .map(|(id, [x, y])| vec![f64::from(id), f64::from(x), f64::from(y)])
    }

    #[napi]
    pub fn page_geometry(&self) -> Vec<f64> {
        self.inner.enter();
        self.inner
            .page_geometry()
            .iter()
            .flatten()
            .map(|&value| f64::from(value))
            .collect()
    }

    #[napi]
    pub fn page_margins(&self) -> Vec<PageMargin> {
        self.inner.enter();
        self.inner
            .page_margins()
            .into_iter()
            .map(|margin| PageMargin {
                page: margin.page as u32,
                text: margin.text,
                x: f64::from(margin.x),
                y: f64::from(margin.y),
                width: f64::from(margin.width),
                height: f64::from(margin.height),
                baseline: f64::from(margin.baseline),
                size: f64::from(margin.style.font_size),
            })
            .collect()
    }

    #[napi]
    pub fn page_repeats(&self) -> Vec<u32> {
        self.inner.enter();
        self.inner.page_repeats()
    }

    #[napi]
    pub fn end_print(&mut self) {
        self.inner.enter();
        self.inner.end_print();
    }

    #[napi]
    pub fn render(&mut self) -> Vec<RenderNode> {
        self.inner.enter();
        self.inner
            .render_nodes()
            .iter()
            .map(|node| RenderNode {
                id: node.id,
                parent: node.parent,
                x: f64::from(node.frame.x),
                y: f64::from(node.frame.y),
                width: f64::from(node.frame.width),
                height: f64::from(node.frame.height),
                text: node.text().map(str::to_owned),
            })
            .collect()
    }

    #[napi]
    pub fn tick(&mut self, now: f64) -> u32 {
        self.inner.enter();
        self.inner.tick(now)
    }

    #[napi]
    pub fn animating(&self) -> bool {
        self.inner.enter();
        self.inner.animating()
    }

    #[napi]
    pub fn animations(&mut self, request: String) -> String {
        self.inner.enter();
        self.inner.animation_request(&request)
    }

    #[napi]
    pub fn text(&mut self, request: String) -> String {
        self.inner.enter();
        self.inner.text_request(&request)
    }

    #[napi]
    pub fn computed(&mut self, id: u32, property: String) -> Option<String> {
        self.inner.enter();
        self.inner.css_value(id, &property)
    }

    #[napi]
    pub fn wanted_fonts(&mut self) -> Vec<u32> {
        self.inner.enter();
        self.inner.take_wanted_fonts()
    }

    #[napi]
    pub fn wanted_images(&mut self) -> Vec<String> {
        self.inner.enter();
        let mut wanted = std::mem::take(&mut self.wanted);
        wanted.extend(
            self.inner
                .take_wanted_images()
                .iter()
                .map(|url| url.to_string()),
        );
        wanted
    }

    #[napi]
    pub fn requeue_pending_images(&mut self) {
        self.inner.enter();
        self.inner.requeue_pending_images();
    }

    #[napi]
    pub fn replaced_images(&self) -> Vec<ReplacedImage> {
        self.inner.enter();
        self.inner
            .replaced_images()
            .into_iter()
            .map(|(node, url)| ReplacedImage {
                node,
                url: url.to_string(),
            })
            .collect()
    }

    #[napi]
    pub fn set_image_data(&mut self, url: String, data: Option<Buffer>) {
        self.inner.enter();
        let picture = data.and_then(|data| nativium_core::mask::Picture::decode(&data));
        self.inner.set_picture(&url, picture);
    }

    #[napi]
    pub fn fonts(&self) -> String {
        self.inner.enter();
        self.inner.fonts_report()
    }

    #[napi]
    pub fn set_font_status(&mut self, index: u32, status: u8) {
        self.inner.enter();
        self.inner.set_font_status(index as usize, status);
    }

    #[napi]
    pub fn font_faces(&self) -> Vec<FontFace> {
        self.inner.enter();
        let pair = |values: [f32; 2]| values.map(f64::from).to_vec();
        self.inner
            .font_faces()
            .map(|face| FontFace {
                family: face.family.clone(),
                sources: face
                    .sources
                    .iter()
                    .map(|source| FontSource {
                        url: source.url.clone(),
                        local: source.local,
                        format: source.format.clone(),
                    })
                    .collect(),
                weight: pair(face.weight),
                style: ["normal", "italic", "oblique"][usize::from(face.style.min(2))].to_owned(),
                oblique: pair(face.oblique),
                stretch: pair(face.stretch),
                ranges: face.ranges.iter().map(|range| range.to_vec()).collect(),
                display: ["auto", "block", "swap", "fallback", "optional"]
                    [usize::from(face.display.min(4))]
                .to_owned(),
            })
            .collect()
    }

    #[napi]
    pub fn query(&self, scope: u32, selector: String) -> Option<Vec<u32>> {
        self.inner.enter();
        self.inner.query(scope, &selector)
    }

    #[napi]
    pub fn matches(&self, id: u32, selector: String, scope: u32) -> Option<bool> {
        self.inner.enter();
        self.inner.matches(id, &selector, scope)
    }

    #[napi]
    pub fn theme_color(&self) -> Option<String> {
        self.inner.enter();
        self.inner.theme_color().map(|color| {
            let channel = |value: f32| (value * 255.0).round().clamp(0.0, 255.0);
            format!(
                "rgb({}, {}, {})",
                channel(color.r),
                channel(color.g),
                channel(color.b)
            )
        })
    }

    #[napi]
    pub fn media_matches(&self, query: String, scope: u32) -> bool {
        self.inner.enter();
        self.inner.media_matches(&query, scope)
    }

    #[napi]
    pub fn attribute(&self, id: u32, name: String) -> Option<String> {
        self.inner.enter();
        self.inner
            .attribute(id, &name)
            .map(std::borrow::Cow::into_owned)
    }

    #[napi]
    pub fn layout(&mut self) -> Vec<f64> {
        self.inner.enter();
        let ids: Vec<u32> = self
            .inner
            .render_nodes()
            .iter()
            .filter(|node| node.id == node.node)
            .map(|node| node.id)
            .collect();
        let mut out = Vec::with_capacity(ids.len() * 5);
        for id in ids {
            if let Some(frame) = self.inner.absolute_frame(id) {
                out.extend([id as f32, frame.x, frame.y, frame.width, frame.height].map(f64::from));
            }
        }
        out
    }

    #[napi]
    pub fn set_scroll(&mut self, id: u32, x: f64, y: f64) {
        self.inner.enter();
        self.inner.set_scroll(id, x as f32, y as f32);
    }

    #[napi]
    pub fn snap(&mut self, id: u32, x: f64, y: f64, dx: f64, dy: f64) -> Option<Vec<f64>> {
        self.inner.enter();
        self.inner
            .snap_release(id, [x as f32, y as f32], [dx as f32, dy as f32])
            .map(|position| position.map(f64::from).to_vec())
    }

    #[napi]
    pub fn scroll(&mut self, id: u32) -> Option<Vec<f64>> {
        self.inner.enter();
        self.inner.update();
        let node = self
            .inner
            .rendered()
            .iter()
            .find(|node| node.id == id)?
            .clone();
        let axes = self.inner.scroll_axes(&node);
        let (x, y) = self.inner.scroll_offset(id);
        let [min_x, min_y, max_x, max_y] = self.inner.scroll_range(&node);
        Some(
            [
                f32::from(axes),
                node.content[0],
                node.content[1],
                x,
                y,
                min_x,
                min_y,
                max_x,
                max_y,
            ]
            .map(f64::from)
            .to_vec(),
        )
    }

    #[napi]
    pub fn hit_test(&mut self, x: f64, y: f64) -> Option<u32> {
        self.inner.enter();
        self.inner.hit_test(x as f32, y as f32)
    }

    #[napi]
    pub fn hit_test_surface(&mut self, surface: u32, x: f64, y: f64) -> Option<u32> {
        self.inner.enter();
        self.inner.hit_test_surface(surface, x as f32, y as f32)
    }

    #[napi]
    pub fn resize_begin(&mut self, x: f64, y: f64, surface: Option<u32>) -> Option<u32> {
        self.inner.enter();
        self.inner.resize_begin(surface, x as f32, y as f32)
    }

    #[napi]
    pub fn resize_move(&mut self, x: f64, y: f64) -> Vec<f64> {
        self.inner.enter();
        self.inner
            .resize_move(x as f32, y as f32)
            .map(|size| size.map_or(f64::NAN, f64::from))
            .to_vec()
    }

    #[napi]
    pub fn set_surface(&mut self, id: u32, width: Option<f64>, insets: Option<Vec<f64>>) {
        self.inner.enter();
        let insets = insets.map_or([0.0; 4], |sides| {
            std::array::from_fn(|i| sides.get(i).copied().unwrap_or(0.0) as f32)
        });
        self.inner.set_surface(
            id,
            width.map(|width| nativium_core::Surface {
                width: width as f32,
                insets,
            }),
        );
    }

    #[napi]
    pub fn surfaces(&self) -> Vec<u32> {
        self.inner.enter();
        self.inner.surface_roots()
    }

    #[napi]
    pub fn press(&mut self, id: Option<u32>) {
        self.inner.enter();
        self.inner.press(id);
    }

    #[napi]
    pub fn tap_highlight(&mut self, id: u32) -> Vec<f64> {
        self.inner.enter();
        self.inner
            .tap_highlight(id)
            .map_or_else(Vec::new, |highlight| {
                let color = highlight.color;
                [color.r, color.g, color.b, color.a, highlight.stroke]
                    .into_iter()
                    .chain(highlight.radii)
                    .chain(
                        highlight
                            .rects
                            .iter()
                            .flat_map(|frame| [frame.x, frame.y, frame.width, frame.height]),
                    )
                    .map(f64::from)
                    .collect()
            })
    }

    #[napi]
    pub fn fragments(&mut self, id: u32) -> Vec<f64> {
        self.inner.enter();
        self.inner
            .absolute_fragments(id)
            .iter()
            .flat_map(|frame| [frame.x, frame.y, frame.width, frame.height].map(f64::from))
            .collect()
    }

    #[napi]
    pub fn svg(&mut self, id: u32) -> Option<Svg> {
        self.inner.enter();
        let list = self.inner.svg_geometry(id)?.clone();
        Some(Svg {
            key: self.inner.drawing_key(id).to_string(),
            commands: list
                .commands
                .iter()
                .filter(|command| {
                    !matches!(
                        command,
                        nativium_core::vector::Command::Shape { painted: true, .. }
                    )
                })
                .map(|command| svg_command(&list, command))
                .collect(),
        })
    }

    #[napi]
    pub fn paint(&mut self, id: u32, rect: Vec<f64>, scale: f64) -> Option<Painted> {
        self.inner.enter();
        let rect = std::array::from_fn(|i| rect.get(i).copied().unwrap_or(0.0) as f32);
        let painted = nativium_core::reference::paint(&mut self.inner, id, rect, scale as f32)?;
        Some(Painted {
            pixels: painted.pixmap.take().into(),
            glyph_edges: painted.glyph_edges.take().into(),
        })
    }

    #[napi]
    pub fn frame(&mut self) -> u32 {
        self.inner.enter();
        let commit = nativium_core::ffi::commit(
            &mut self.inner,
            &mut self.frames,
            Some(&mut self.committed),
            true,
            false,
        );
        self.wanted
            .extend(commit.wanted_images().map(str::to_owned));
        self.inner.accessibility_changes();
        commit.changed() as u32
    }

    #[napi]
    pub fn stats(&mut self) -> Stats {
        self.inner.enter();
        let stats = self.inner.take_stats();
        Stats {
            restyled: stats.restyled,
            built: stats.built,
            laid_out: stats.laid_out,
            measured: stats.measured,
            reused: stats.reused,
            placed: stats.placed,
            full: stats.full,
            accessible: stats.accessible,
            sent: std::mem::take(&mut self.frames.sent),
        }
    }

    #[napi(js_name = "a11yTree")]
    pub fn a11y_tree(&mut self) -> Buffer {
        self.inner.enter();
        let mut out = Vec::new();
        nativium_core::a11y::wire::tree(self.inner.accessibility(), &mut out);
        out.into()
    }

    #[napi(js_name = "a11yChanges")]
    pub fn a11y_changes(&mut self) -> Buffer {
        self.inner.enter();
        let diff = self.inner.accessibility_changes();
        let mut out = Vec::new();
        nativium_core::a11y::wire::diff(self.inner.accessibility(), &diff, &mut out);
        out.into()
    }

    #[napi(js_name = "a11yFocusOrder")]
    pub fn a11y_focus_order(&mut self) -> Vec<u32> {
        self.inner.enter();
        self.inner.focus_order()
    }

    #[napi]
    pub fn pseudo(&mut self, id: u32, tag: String) -> Option<u32> {
        self.inner.enter();
        self.inner.pseudo_node(id, &tag)
    }

    #[napi]
    pub fn scroll_size(&mut self, id: u32) -> Option<Vec<f64>> {
        self.inner.enter();
        Some(self.inner.scroll_size(id)?.map(f64::from).to_vec())
    }

    #[napi(js_name = "paintLayers")]
    pub fn paint_layers(&mut self) -> Vec<u32> {
        self.inner.enter();
        self.inner
            .paint_layers()
            .into_iter()
            .flat_map(|(id, layer)| [id, layer])
            .collect()
    }

    #[napi(js_name = "svgQuery")]
    pub fn svg_query(
        &mut self,
        id: u32,
        op: u32,
        text: Option<String>,
        args: Vec<f64>,
    ) -> Option<Vec<f64>> {
        self.inner.enter();
        let args: Vec<f32> = args.iter().map(|&value| value as f32).collect();
        let values = self
            .inner
            .svg_query(id, op, text.as_deref().unwrap_or_default(), &args)?;
        Some(values.into_iter().map(f64::from).collect())
    }

    #[napi]
    pub fn rect(&mut self, id: u32) -> Option<Vec<f64>> {
        self.inner.enter();
        let frame = self.inner.absolute_frame(id)?;
        Some(
            [frame.x, frame.y, frame.width, frame.height]
                .map(f64::from)
                .to_vec(),
        )
    }
}

impl Default for Core {
    fn default() -> Self {
        Self::new()
    }
}

#[napi(js_name = "a11yRoles")]
pub fn a11y_roles() -> Vec<String> {
    (0..nativium_core::a11y::wire::ROLE_COUNT)
        .map(|code| nativium_core::a11y::wire::role_name(code).to_owned())
        .collect()
}

#[napi]
pub fn supports(name: String, value: String) -> bool {
    supports_declaration(&name, &value)
}

#[napi]
pub fn csp_check(policy: String, directive: String, url: String) -> u32 {
    nativium_core::csp::check(&policy, &directive, &url)
}

#[napi]
pub fn keepalive_next(state: String, status: u16, headers: String) -> Option<String> {
    nativium_core::keepalive::next(&state, status, &headers)
}

#[napi]
pub fn updates_run(request: String) -> String {
    nativium_core::updates::run(&request)
}

#[napi(object)]
pub struct Delivery {
    pub port: u32,
    pub json: String,
    pub data: Option<Buffer>,
    pub ports: Vec<u32>,
}

fn waker(wake: Function<(), ()>) -> Result<ports::Wake> {
    let tsfn = wake
        .build_threadsafe_function::<()>()
        .callee_handled::<false>()
        .weak::<true>()
        .build_callback(|_| Ok(()))?;
    Ok(Box::new(move || {
        tsfn.call((), ThreadsafeFunctionCallMode::NonBlocking);
    }))
}

#[napi]
pub fn ports_attach(wake: Option<Function<(), ()>>, parent: Option<u32>) -> Result<u32> {
    let wake = match wake {
        Some(wake) => waker(wake)?,
        None => Box::new(|| {}),
    };
    Ok(ports::with(|router| router.attach(wake, parent)))
}

#[napi]
pub fn ports_wake(runtime: u32, wake: Function<(), ()>) -> Result<()> {
    let wake = waker(wake)?;
    ports::with(|router| router.set_wake(runtime, wake));
    Ok(())
}

#[napi]
pub fn ports_detach(runtime: u32) {
    ports::with(|router| router.detach(runtime));
}

#[napi]
pub fn ports_channel(runtime: u32) -> Vec<u32> {
    let (first, second) = ports::with(|router| router.channel(runtime));
    vec![first, second]
}

#[napi]
pub fn ports_join(runtime: u32, name: String) -> u32 {
    ports::with(|router| router.join(runtime, &name))
}

#[napi]
pub fn ports_post(
    runtime: u32,
    port: u32,
    json: String,
    data: Option<Buffer>,
    transfer: Vec<u32>,
) -> bool {
    let data = data.map(|data| data.to_vec()).unwrap_or_default();
    ports::with(|router| router.post(runtime, port, json, data, transfer))
}

#[napi]
pub fn ports_start(runtime: u32, port: u32) {
    ports::with(|router| router.start(runtime, port));
}

#[napi]
pub fn ports_close(runtime: u32, port: u32) {
    ports::with(|router| router.close(runtime, port));
}

#[napi]
pub fn ports_transfer(from: u32, port: u32, to: u32) -> bool {
    ports::with(|router| router.transfer(from, port, to))
}

#[napi]
pub fn ports_next(runtime: u32) -> Option<Delivery> {
    let message = ports::with(|router| router.next(runtime))?;
    Some(Delivery {
        port: message.port,
        json: message.json,
        data: (!message.data.is_empty()).then(|| Buffer::from(message.data)),
        ports: message.ports,
    })
}

#[napi(object)]
pub struct StoredBlob {
    pub kind: String,
    pub data: Buffer,
}

#[napi]
pub fn blobs_register(runtime: u32, url: String, kind: String, data: Option<Buffer>) -> bool {
    let data = data.map(|data| data.to_vec()).unwrap_or_default();
    ports::with(|router| router.register_blob(runtime, &url, kind, data))
}

#[napi]
pub fn blobs_revoke(url: String) {
    ports::with(|router| router.revoke_blob(&url));
}

#[napi]
pub fn blobs_read(url: String) -> Option<StoredBlob> {
    let blob = ports::with(|router| router.blob(&url))?;
    Some(StoredBlob {
        kind: blob.kind,
        data: Buffer::from(blob.bytes.to_vec()),
    })
}

#[napi]
pub fn svg_size(data: Buffer) -> Option<Vec<f64>> {
    let intrinsic = nativium_core::svg_image::intrinsic(&data)?;
    let [natural_width, natural_height] = intrinsic.natural();
    Some(
        [
            natural_width,
            natural_height,
            intrinsic.width.unwrap_or(-1.0),
            intrinsic.height.unwrap_or(-1.0),
            intrinsic.ratio.unwrap_or(0.0),
        ]
        .map(f64::from)
        .to_vec(),
    )
}

#[napi]
pub fn canvas_run(commands: Float64Array, strings: Vec<String>, data: Option<Buffer>) -> Buffer {
    let borrowed: Vec<&str> = strings.iter().map(String::as_str).collect();
    let data = data.as_deref().unwrap_or(&[]);
    Buffer::from(nativium_core::canvas::run(&commands, &borrowed, data))
}

#[napi]
pub fn canvas_put_frame(width: u32, height: u32, rotation: u32, pixels: Buffer) -> u32 {
    let stride = width as usize * 4;
    nativium_core::canvas::put_frame(0, width, height, rotation, &pixels, stride)
}

pub mod crypto {
    use napi::bindgen_prelude::Buffer;
    use napi_derive::napi;
    use nativium_crypto as crypto;
    use zeroize::Zeroizing;

    fn handle(value: f64) -> u64 {
        value as u64
    }

    fn buffer(bytes: &[u8]) -> Buffer {
        Buffer::from(bytes.to_vec())
    }

    #[napi]
    pub fn crypto_key_new(bytes: Buffer, extractable: bool) -> f64 {
        crypto::insert(Zeroizing::new(bytes.to_vec()), extractable) as f64
    }

    #[napi]
    pub fn crypto_key_random(length: u32, extractable: bool) -> f64 {
        crypto::random(length as usize)
            .map_or(0.0, |bytes| crypto::insert(bytes, extractable) as f64)
    }

    #[napi]
    pub fn crypto_key_retain(value: f64) {
        crypto::retain(handle(value));
    }

    #[napi]
    pub fn crypto_key_release(value: f64) {
        crypto::release(handle(value));
    }

    #[napi]
    pub fn crypto_key_extractable(value: f64) -> bool {
        crypto::is_extractable(handle(value)).unwrap_or(false)
    }

    #[napi]
    pub fn crypto_key_read(value: f64) -> Option<Buffer> {
        crypto::read(handle(value)).map(|bytes| buffer(&bytes))
    }

    #[napi]
    pub fn crypto_seal(value: f64) -> Option<Buffer> {
        crypto::seal(handle(value)).map(|sealed| buffer(&sealed))
    }

    #[napi]
    pub fn crypto_unseal(sealed: Buffer) -> f64 {
        crypto::unseal(&sealed).map_or(0.0, |value| value as f64)
    }

    #[napi]
    pub fn ed25519_public(value: f64) -> Option<Buffer> {
        crypto::ed25519_public(handle(value)).map(|public| buffer(&public))
    }

    #[napi]
    pub fn ed25519_sign(value: f64, message: Buffer) -> Option<Buffer> {
        crypto::ed25519_sign(handle(value), &message).map(|signature| buffer(&signature))
    }

    #[napi]
    pub fn ed25519_verify(public: Buffer, message: Buffer, signature: Buffer) -> bool {
        let (Ok(public), Ok(signature)) = (
            <[u8; 32]>::try_from(&*public),
            <[u8; 64]>::try_from(&*signature),
        ) else {
            return false;
        };
        crypto::ed25519_verify(&public, &message, &signature)
    }

    #[napi]
    pub fn x25519_public(value: f64) -> Option<Buffer> {
        crypto::x25519_public(handle(value)).map(|public| buffer(&public))
    }

    #[napi]
    pub fn x25519_derive(value: f64, peer: Buffer) -> Option<Buffer> {
        let peer = <[u8; 32]>::try_from(&*peer).ok()?;
        crypto::x25519_derive(handle(value), &peer).map(|shared| buffer(shared.as_ref()))
    }

    #[napi]
    pub fn ml_kem_public(level: u32, value: f64) -> Option<Buffer> {
        crypto::ml_kem_public(level, handle(value)).map(|public| buffer(&public))
    }

    #[napi]
    pub fn ml_kem_encapsulate(level: u32, public: Buffer) -> Option<Vec<Buffer>> {
        crypto::ml_kem_encapsulate(level, &public)
            .map(|(ciphertext, shared)| vec![buffer(&ciphertext), buffer(shared.as_ref())])
    }

    #[napi]
    pub fn ml_kem_decapsulate(level: u32, value: f64, ciphertext: Buffer) -> Option<Buffer> {
        crypto::ml_kem_decapsulate(level, handle(value), &ciphertext)
            .map(|shared| buffer(shared.as_ref()))
    }

    #[napi]
    pub fn ml_dsa_public(level: u32, value: f64) -> Option<Buffer> {
        crypto::ml_dsa_public(level, handle(value)).map(|public| buffer(&public))
    }

    #[napi]
    pub fn ml_dsa_sign(level: u32, value: f64, message: Buffer, context: Buffer) -> Option<Buffer> {
        crypto::ml_dsa_sign(level, handle(value), &message, &context)
            .map(|signature| buffer(&signature))
    }

    #[napi]
    pub fn ml_dsa_verify(
        level: u32,
        public: Buffer,
        message: Buffer,
        context: Buffer,
        signature: Buffer,
    ) -> bool {
        crypto::ml_dsa_verify(level, &public, &message, &context, &signature)
    }

    #[napi]
    pub fn chacha20_poly1305(
        key: Buffer,
        iv: Buffer,
        aad: Buffer,
        data: Buffer,
        encrypt: bool,
    ) -> Option<Buffer> {
        crypto::chacha20_poly1305(&key, &iv, &aad, &data, encrypt).map(|bytes| buffer(&bytes))
    }
}

#[napi(js_name = "Codec")]
pub struct NodeCodec(nativium_core::codec::Codec);

#[napi]
impl NodeCodec {
    #[napi(constructor)]
    pub fn new(format: u32, decompress: bool) -> Self {
        let format = match format {
            0 => nativium_core::codec::Format::Gzip,
            1 => nativium_core::codec::Format::Deflate,
            _ => nativium_core::codec::Format::DeflateRaw,
        };
        Self(nativium_core::codec::Codec::new(format, decompress))
    }

    #[napi]
    pub fn push(&mut self, input: &[u8], finish: bool) -> Result<Buffer> {
        self.0
            .push(input, finish)
            .map(|()| Buffer::from(self.0.output.clone()))
            .map_err(|error| napi::Error::from_reason(error.0))
    }
}

pub mod tracks {
    use napi::bindgen_prelude::{Function, Result};
    use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
    use napi_derive::napi;
    use nativium_core::tracks as core;
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::{Mutex, MutexGuard, OnceLock};

    #[derive(Default)]
    struct Probes {
        stopped: Vec<u32>,
        frames: HashMap<u32, (u32, u32)>,
        next: u32,
    }

    fn probes() -> MutexGuard<'static, Probes> {
        static PROBES: OnceLock<Mutex<Probes>> = OnceLock::new();
        PROBES
            .get_or_init(Mutex::default)
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    extern "C" fn stopped(context: *mut c_void) {
        let source = unsafe { &*context.cast::<AtomicU32>() }.load(Ordering::Acquire);
        probes().stopped.push(source);
    }

    extern "C" fn released(context: *mut c_void) {
        drop(unsafe { Box::from_raw(context.cast::<AtomicU32>()) });
    }

    extern "C" fn counted(context: *mut c_void, frame: *const core::SnVideoFrame) {
        let is_black = unsafe { (*frame).format } == core::FORMAT_BLACK;
        let mut probes = probes();
        let entry = probes.frames.entry(context as usize as u32).or_default();
        entry.0 += 1;
        if is_black {
            entry.1 += 1;
        }
    }

    type Observer = ThreadsafeFunction<u32, (), u32, napi::Status, false, true>;

    extern "C" fn observed(context: *mut c_void, event: u32) {
        let observer = unsafe { &*context.cast::<Observer>() };
        observer.call(event, ThreadsafeFunctionCallMode::NonBlocking);
    }

    extern "C" fn forget(context: *mut c_void) {
        drop(unsafe { Box::from_raw(context.cast::<Observer>()) });
    }

    #[napi(object)]
    pub struct TrackSettings {
        pub width: u32,
        pub height: u32,
        pub frame_rate: f64,
        pub sample_rate: u32,
        pub channel_count: u32,
    }

    #[napi]
    pub fn tracks_table() -> f64 {
        core::sn_media_tracks() as usize as f64
    }

    #[napi]
    pub fn track_source(kind: u32, width: Option<u32>, height: Option<u32>) -> u32 {
        let id = Box::into_raw(Box::new(AtomicU32::new(0)));
        let source = core::sn_source_create(
            kind,
            core::SnTrackSource {
                context: id.cast::<c_void>(),
                stop: Some(stopped),
                release: Some(released),
            },
        );
        unsafe { &*id }.store(source, Ordering::Release);
        let is_video = kind == core::KIND_VIDEO;
        core::sn_source_set_settings(
            source,
            core::SnTrackSettings {
                width: width.unwrap_or(0),
                height: height.unwrap_or(0),
                frame_rate: if is_video { 30.0 } else { 0.0 },
                sample_rate: if is_video { 0 } else { 48000 },
                channel_count: u32::from(!is_video),
            },
        );
        source
    }

    #[napi]
    pub fn track_source_push(source: u32, width: u32, height: u32, timestamp_us: Option<f64>) {
        static PHASE: AtomicU32 = AtomicU32::new(0);
        core::fake_push_video(
            source,
            width,
            height,
            PHASE.fetch_add(7, Ordering::Relaxed),
            timestamp_us.unwrap_or(0.0) as i64,
        );
    }

    #[napi]
    pub fn track_audio_source(sample_rate: u32, channels: u32) -> Vec<u32> {
        let source = core::sn_source_create(
            core::KIND_AUDIO,
            core::SnTrackSource {
                context: std::ptr::null_mut(),
                stop: None,
                release: None,
            },
        );
        core::sn_source_set_settings(
            source,
            core::SnTrackSettings {
                width: 0,
                height: 0,
                frame_rate: 0.0,
                sample_rate,
                channel_count: channels,
            },
        );
        vec![source, core::sn_track_create(source)]
    }

    #[napi]
    pub fn track_source_push_audio(
        source: u32,
        samples: napi::bindgen_prelude::Int16Array,
        channels: u32,
        sample_rate: u32,
        timestamp_us: f64,
    ) {
        if channels == 0 {
            return;
        }
        let frame = core::SnAudioFrame {
            samples: samples.as_ptr(),
            frames: samples.len() as u32 / channels,
            channels,
            sample_rate,
            timestamp_us: timestamp_us as i64,
        };
        unsafe { core::sn_source_push_audio(source, &frame) };
    }

    #[napi]
    pub fn track_source_muted(source: u32, muted: bool) {
        core::sn_source_set_muted(source, muted);
    }

    #[napi]
    pub fn track_source_end(source: u32) {
        core::sn_source_end(source);
    }

    #[napi]
    pub fn track_fake_capture(
        kind: u32,
        width: u32,
        height: u32,
        frame_rate: f64,
        sample_rate: u32,
        channels: u32,
    ) -> u32 {
        core::sn_fake_capture(kind, width, height, frame_rate, sample_rate, channels)
    }

    #[napi]
    pub fn track_fake_reconfigure(track: u32, width: u32, height: u32, frame_rate: f64) -> bool {
        core::sn_fake_reconfigure(track, width, height, frame_rate)
    }

    #[napi]
    pub fn track_create(source: u32) -> u32 {
        core::sn_track_create(source)
    }

    #[napi]
    pub fn track_capture_canvas(frame_rate: f64) -> Vec<u32> {
        let source = core::sn_canvas_capture(frame_rate);
        vec![source, core::sn_track_create(source)]
    }

    #[napi]
    pub fn track_push_canvas(source: u32, canvas: u32) -> bool {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_micros() as i64);
        core::sn_canvas_capture_push(source, canvas, now)
    }

    #[napi]
    pub fn track_clone(track: u32) -> u32 {
        core::sn_track_clone(track)
    }

    #[napi]
    pub fn track_stop(track: u32) {
        core::sn_track_stop(track);
    }

    #[napi]
    pub fn track_release(track: u32) {
        core::sn_track_release(track);
    }

    #[napi]
    pub fn track_adopt(env: napi::Env, track: u32) -> Result<()> {
        core::sn_track_adopt(track, crate::owner(&env)?);
        Ok(())
    }

    #[napi]
    pub fn tracks_live() -> u32 {
        core::sn_tracks_live()
    }

    #[napi]
    pub fn track_set_enabled(track: u32, enabled: bool) {
        core::sn_track_set_enabled(track, enabled);
    }

    #[napi]
    pub fn track_state(track: u32) -> u32 {
        core::sn_track_state(track)
    }

    #[napi]
    pub fn track_kind(track: u32) -> u32 {
        core::sn_track_kind(track)
    }

    #[napi]
    pub fn track_settings(track: u32) -> TrackSettings {
        let settings = core::sn_track_settings(track);
        TrackSettings {
            width: settings.width,
            height: settings.height,
            frame_rate: settings.frame_rate,
            sample_rate: settings.sample_rate,
            channel_count: settings.channel_count,
        }
    }

    #[napi]
    pub fn track_observe(track: u32, callback: Function<u32, ()>) -> Result<u32> {
        let observer: Observer = callback
            .build_threadsafe_function::<u32>()
            .callee_handled::<false>()
            .weak::<true>()
            .build()?;
        let sink = core::SnTrackSink {
            context: Box::into_raw(Box::new(observer)).cast::<c_void>(),
            video: None,
            audio: None,
            event: Some(observed),
            release: Some(forget),
        };
        Ok(core::sn_track_add_sink(track, sink))
    }

    #[napi]
    pub fn track_unobserve(track: u32, sink: u32) {
        core::sn_track_remove_sink(track, sink);
    }

    #[napi]
    pub fn track_count_frames(track: u32) -> u32 {
        let key = {
            let mut probes = probes();
            probes.next += 1;
            probes.next
        };
        core::sn_track_add_sink(
            track,
            core::SnTrackSink {
                context: key as usize as *mut c_void,
                video: Some(counted),
                audio: None,
                event: None,
                release: None,
            },
        );
        key
    }

    #[napi]
    pub fn track_frames(key: u32) -> Vec<u32> {
        let (count, black) = probes().frames.get(&key).copied().unwrap_or_default();
        vec![count, black]
    }

    #[napi]
    pub fn track_stopped_sources() -> Vec<u32> {
        probes().stopped.clone()
    }
}

#[cfg(not(windows))]
pub mod buffers {
    use std::sync::atomic::{AtomicU32, Ordering};

    use napi::bindgen_prelude::Result;
    use napi::{Env, JsValue, Unknown};
    use napi_derive::napi;

    use crate::v8;

    static RELEASED_SHARED_BLOCKS: AtomicU32 = AtomicU32::new(0);

    struct SharedBlock(Box<[u8]>);

    impl Drop for SharedBlock {
        fn drop(&mut self) {
            RELEASED_SHARED_BLOCKS.fetch_add(1, Ordering::SeqCst);
        }
    }

    #[napi]
    pub fn external_shared_array_buffer(env: &Env, length: u32) -> Unknown<'_> {
        let mut block = SharedBlock(vec![0; length as usize].into_boxed_slice());
        let data = block.0.as_mut_ptr();
        unsafe {
            Unknown::from_raw_unchecked(
                env.raw(),
                v8::external_shared_array_buffer(data, length as usize, block),
            )
        }
    }

    #[napi]
    pub fn set_detachable(buffer: Unknown<'_>, detachable: bool) -> bool {
        unsafe { v8::set_detachable(buffer.raw(), detachable) }
    }

    #[napi]
    pub fn is_detachable(buffer: Unknown<'_>) -> bool {
        unsafe { v8::is_detachable(buffer.raw()) }
    }

    #[napi]
    pub fn detach_buffer(buffer: Unknown<'_>) -> bool {
        unsafe { v8::detach(buffer.raw()) }
    }

    #[napi]
    pub fn released_shared_blocks() -> u32 {
        RELEASED_SHARED_BLOCKS.load(Ordering::SeqCst)
    }

    #[napi(js_name = "ResizableArrayBuffer")]
    pub struct NodeResizableBuffer(v8::ResizableBuffer);

    #[napi]
    impl NodeResizableBuffer {
        #[napi(constructor)]
        pub fn new(length: u32, max_length: u32) -> Result<Self> {
            unsafe { v8::ResizableBuffer::new(length as usize, max_length as usize) }
                .map(Self)
                .ok_or_else(|| napi::Error::from_reason("Invalid array buffer length"))
        }

        #[napi(getter)]
        pub fn buffer<'env>(&self, env: &'env Env) -> Unknown<'env> {
            unsafe { Unknown::from_raw_unchecked(env.raw(), self.0.value()) }
        }

        #[napi(getter)]
        pub fn address(&self) -> f64 {
            self.0.data() as usize as f64
        }

        #[napi(getter)]
        pub fn byte_length(&self) -> f64 {
            self.0.len() as f64
        }

        #[napi]
        pub fn resize(&mut self, length: u32) -> bool {
            self.0.resize(length as usize)
        }

        #[napi]
        pub fn byte(&self, offset: u32) -> Option<u32> {
            let offset = offset as usize;
            (offset < self.0.len()).then(|| u32::from(unsafe { *self.0.data().add(offset) }))
        }

        #[napi]
        pub fn set_byte(&mut self, offset: u32, value: u8) -> bool {
            let offset = offset as usize;
            let inside = offset < self.0.len();
            if inside {
                unsafe { *self.0.data().add(offset) = value };
            }
            inside
        }
    }
}
