#ifndef NATIVIUM_H
#define NATIVIUM_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct FontBox FontBox;

typedef struct SnCodec SnCodec;

typedef struct SnCommit SnCommit;

typedef struct SnCore SnCore;

typedef struct SnHits SnHits;

typedef struct SnImageSink SnImageSink;

typedef struct SnNodeData SnNodeData;

typedef struct SnPathSink SnPathSink;

typedef struct SnPin SnPin;

typedef struct SnSnap SnSnap;

typedef struct SnSvgImage SnSvgImage;

typedef bool (*SnMeasureView)(void *context,
                              uint32_t node,
                              float known_width,
                              float known_height,
                              float available_width,
                              float available_height,
                              float font_size,
                              float *out);

typedef struct {
  float width;
  float ascent;
  float descent;
  float line_height;
  float x_height;
  float avg_char_width;
  float max_char_width;
  float vertical;
  float float_ascent;
  float underline_position;
  float underline_thickness;
  float cap_height;
  float used[2];
  float typo[2];
} SnMeasured;

typedef struct {
  const uint8_t *ptr;
  size_t len;
} SnStr;

typedef struct {
  SnStr family;
  float size;
  uint16_t weight;
  bool italic;
  float letter_spacing;
  float line_height;
  uint8_t numeric;
  SnStr features;
} SnFont;

typedef SnMeasured (*SnMeasure)(void *context, SnStr text, const SnFont *font);

typedef void (*SnCarets)(void *context,
                         SnStr text,
                         const SnFont *font,
                         bool rtl,
                         float *out,
                         size_t count);

typedef struct {
  float width;
  float height;
  float font_scale;
  bool dark;
  bool hover;
  bool coarse_pointer;
  bool any_hover;
  bool any_fine_pointer;
  bool reduced_motion;
  bool more_contrast;
  bool reduced_transparency;
  bool inverted_colors;
  bool high_dynamic_range;
  float safe_area[4];
  float scale;
} SnEnv;

typedef struct {
  uint32_t restyled;
  uint32_t built;
  uint32_t laid_out;
  uint32_t measured;
  uint32_t reused;
  uint32_t placed;
  uint32_t full;
  uint32_t accessible;
  uint32_t sent;
} SnStats;

typedef struct {
  float color[4];
  float radii[8];
  float stroke;
  const float *rects;
  size_t rect_count;
} SnTapHighlight;

typedef struct {
  const float *ptr;
  size_t len;
} SnFloats;

typedef struct {
  const uint32_t *ptr;
  size_t len;
  bool valid;
} SnIds;

typedef struct {
  SnStr url;
  SnStr format;
  bool local;
} SnFontSource;

typedef struct {
  SnStr family;
  const SnFontSource *sources;
  size_t source_count;
  float weight[2];
  uint8_t style;
  float oblique[2];
  float stretch[2];
  const uint32_t *ranges;
  size_t range_count;
  uint8_t display;
} SnFontFace;

typedef struct {
  const SnFontFace *faces;
  size_t count;
  uint32_t generation;
} SnFontFaces;

typedef bool (*SnLocalFontLookup)(SnStr name);

typedef struct {
  float r;
  float g;
  float b;
  float a;
} SnColor;

typedef struct {
  SnColor color;
  float offset;
} SnStop;

typedef struct {
  uint8_t kind;
  SnStr url;
  float origin[4];
  float position[4];
  uint8_t size_mode;
  float size[2];
  float tile[4];
  float step[2];
  uint8_t repeat[2];
  uint8_t clip;
  float start[2];
  float end[2];
  float center[2];
  float radius[2];
  float angle;
  const SnStop *stops;
  size_t stop_count;
  float resolution;
  uint8_t blend;
  bool pixelated;
  bool unoriented;
} SnLayer;

typedef struct {
  SnLayer layer;
  float area[4];
  float slice[4];
  uint8_t percent[4];
  bool fill;
  float widths[4];
  uint8_t repeat[2];
  float scale;
} SnBorderImage;

typedef struct {
  uint8_t kind;
  const float *data;
  size_t len;
} SnRoundedDashes;

typedef struct {
  const uint8_t *verbs;
  size_t verb_count;
  const float *points;
  size_t point_count;
} SnContour;

typedef struct {
  float from[2];
  float to[2];
  float width;
  float intervals[2];
  uint8_t kind;
  uint8_t dot_count;
  float dots[2][4];
} SnBorderLine;

typedef struct {
  const uint8_t *ptr;
  size_t len;
} SnBytes;

typedef void (*SnWake)(void *context);

typedef struct {
  uint32_t port;
  SnStr json;
  SnBytes data;
  const uint32_t *ports;
  size_t count;
} SnDelivery;

typedef struct {
  SnStr kind;
  SnBytes data;
} SnBlob;

typedef SnMeasured (*SnTextPath)(void *context,
                                 SnStr text,
                                 const SnFont *font,
                                 bool rtl,
                                 SnPathSink *sink);

typedef struct {
  void *context;
  bool (*decode)(void *context, const uint8_t *data, size_t len, SnImageSink *sink);
  bool (*encode)(void *context,
                 const uint8_t *rgba,
                 uint32_t width,
                 uint32_t height,
                 uint8_t kind,
                 float quality,
                 SnImageSink *sink);
} SnImageCodec;

typedef struct {
  uint32_t width;
  uint32_t height;
  uint64_t version;
} SnCanvasInfo;

typedef struct {
  float natural_width;
  float natural_height;
  float width;
  float height;
  float ratio;
} SnImageSize;

typedef struct {
  uint32_t node;
  float x;
  float y;
} SnPrintRoot;

typedef struct {
  uint32_t page;
  float x;
  float y;
  float width;
  float height;
  float baseline;
  SnStr text;
  SnFont font;
  SnColor color;
} SnPageMargin;

typedef struct {
  const SnPageMargin *ptr;
  size_t len;
} SnPageMargins;

typedef struct {
  uint32_t id;
  uint32_t parent;
  uint32_t index;
  SnStr tag;
  bool disabled;
  float x;
  float y;
  float width;
  float height;
  bool visible;
  bool clips;
  bool clip_content;
  float clip_inset[4];
  float clip_radii[8];
  float opacity;
  SnColor background;
  float border_width[4];
  SnColor border_color[4];
  SnColor border_inner_color[4];
  float border_radius[8];
  float corner_shape[4];
  uint8_t border_style[4];
  float padding[4];
  SnStr text;
  float baseline;
  bool rtl;
  float word_spacing;
  SnColor color;
  SnFont font;
  uint8_t text_align;
  uint8_t control;
  bool checked;
  bool indeterminate;
  bool pressed;
  bool focused;
  bool readonly;
  bool appearance;
  SnColor accent;
  SnColor placeholder_color;
  SnFont placeholder_font;
  SnColor caret_color;
  bool dark;
  uint8_t scroll;
  float content_width;
  float content_height;
  float scroll_origin[2];
  SnStr image;
  float image_rect[4];
  float transform[6];
  float perspective[3];
  int32_t paint_order;
  bool stacking;
  bool pointer_events;
  float outline_width;
  uint8_t outline_style;
  SnColor outline_color;
  SnColor outline_shades[2];
  float outline_offset;
  uint8_t overscroll[2];
  uint8_t resizer;
  uint8_t effects;
  uint64_t effects_key;
  uint8_t blend;
  uint64_t svg;
  uint32_t layer_parent;
  uint32_t chain;
  uint8_t proxies;
  uint64_t pieces;
  uint64_t clip;
  uint64_t mask;
  uint8_t text_orientation;
  bool pixelated;
  uint8_t image_orientation;
} SnNode;

typedef struct {
  const SnNode *nodes;
  size_t count;
  const uint32_t *removed;
  size_t removed_count;
} SnChanges;

typedef struct {
  uint32_t node;
  uint8_t property;
  uint32_t scroller;
  bool vertical;
  uint32_t count;
  const float *times;
  const float *values;
  bool has_after;
  float before[9];
  float after[9];
  double begin;
  double period;
  double repeat;
} SnTrack;

typedef struct {
  const SnTrack *tracks;
  size_t count;
} SnTracks;

typedef struct {
  bool changed;
  uint32_t container;
  uint32_t scrollers[2];
  const float (*rects)[4];
  size_t count;
} SnSelection;

typedef struct {
  const uint8_t *verbs;
  size_t verb_count;
  const float *points;
  size_t point_count;
  float transform[6];
  uint8_t rule;
} SnSvgPath;

typedef struct {
  uint8_t kind;
  SnColor color;
  float start[2];
  float end[2];
  float radius;
  float start_radius;
  float transform[6];
  uint8_t spread;
  const SnStop *stops;
  size_t stop_count;
  const uint8_t *pixels;
  uint32_t pixel_width;
  uint32_t pixel_height;
} SnSvgPaint;

typedef struct {
  uint8_t kind;
  uint32_t node;
  SnSvgPath path;
  SnSvgPaint paint;
  float width;
  uint8_t cap;
  uint8_t join;
  float miter;
  const float *dashes;
  size_t dash_count;
  float dash_offset;
  float opacity;
  const SnSvgPath *clips;
  size_t clip_count;
  float rect[4];
  const uint8_t *pixels;
  uint32_t pixel_width;
  uint32_t pixel_height;
  const uint8_t *text;
  size_t text_len;
  uint8_t align;
  bool slice;
  SnFont font;
  SnSvgPaint stroke_paint;
} SnSvgCommand;

typedef struct {
  const SnSvgCommand *commands;
  size_t count;
  uint64_t key;
} SnSvg;

typedef struct {
  float x;
  float y;
  float blur;
  float spread;
  SnColor color;
  bool inset;
} SnShadow;

typedef struct {
  uint8_t kind;
  float amount;
  SnShadow shadow;
  float matrix[20];
} SnFilter;

typedef struct {
  uint8_t kind;
  float rect[4];
  float width;
  float intervals[2];
  SnColor color;
} SnEdge;

typedef struct {
  const SnShadow *shadows;
  size_t shadow_count;
  const SnLayer *layers;
  size_t layer_count;
  const SnFilter *filters;
  size_t filter_count;
  const SnFilter *backdrop;
  size_t backdrop_count;
  float area[4];
  const SnEdge *edges;
  size_t edge_count;
  const float (*holes)[4];
  size_t hole_count;
  const float (*clips)[4];
  size_t clip_count;
  SnBorderImage border_image;
} SnPaint;

typedef struct {
  uint8_t kind;
  bool over_text;
  uint8_t skip;
  bool round;
  SnColor color;
  float rect[4];
  float dash[2];
  float phase;
  float center;
  float band[2];
  float dilation;
  float thickness;
} SnTextLine;

typedef struct {
  uint8_t kind;
  float x;
  float y;
  float width;
  float height;
  SnColor color;
} SnTextSpan;

typedef struct {
  const SnTextLine *lines;
  size_t line_count;
  const SnShadow *shadows;
  size_t shadow_count;
  SnStr mark;
  SnColor mark_color;
  float mark_size;
  float mark_y;
  const uint32_t *gaps;
  const float *gap_sizes;
  size_t gap_count;
  float stroke_width;
  SnColor stroke_color;
  const SnTextSpan *highlights;
  size_t highlight_count;
} SnTextPaint;

typedef struct {
  const SnSvgPath *paths;
  size_t count;
  const size_t *levels;
  size_t level_count;
} SnClip;

typedef struct {
  const uint8_t *alpha;
  uint32_t width;
  uint32_t height;
  float rect[4];
} SnMask;

typedef struct {
  uint32_t target;
  uint32_t resizer;
  uint8_t touch_action;
} SnHit;

typedef struct {
  const uint32_t *scrollers;
  const float *offsets;
  size_t scroller_count;
  const uint32_t *played;
  const float *transforms;
  size_t played_count;
} SnShown;

typedef struct {
  void *context;
  void (*stop)(void*);
  void (*release)(void*);
} SnTrackSource;

typedef struct {
  uint32_t format;
  uint32_t width;
  uint32_t height;
  uint32_t rotation;
  int64_t timestamp_us;
  const uint8_t *planes[3];
  int32_t strides[3];
  void *handle;
} SnVideoFrame;

typedef struct {
  const int16_t *samples;
  uint32_t frames;
  uint32_t channels;
  uint32_t sample_rate;
  int64_t timestamp_us;
} SnAudioFrame;

typedef struct {
  uint32_t width;
  uint32_t height;
  double frame_rate;
  uint32_t sample_rate;
  uint32_t channel_count;
} SnTrackSettings;

typedef struct {
  void *context;
  void (*video)(void*, const SnVideoFrame*);
  void (*audio)(void*, const SnAudioFrame*);
  void (*event)(void*, uint32_t);
  void (*release)(void*);
} SnTrackSink;

typedef struct {
  uint32_t version;
  uint32_t (*source_create)(uint32_t, SnTrackSource);
  void (*source_push_video)(uint32_t, const SnVideoFrame*);
  void (*source_push_audio)(uint32_t, const SnAudioFrame*);
  void (*source_set_muted)(uint32_t, bool);
  void (*source_set_settings)(uint32_t, SnTrackSettings);
  void (*source_end)(uint32_t);
  uint32_t (*track_create)(uint32_t);
  uint32_t (*track_clone)(uint32_t);
  void (*track_stop)(uint32_t);
  void (*track_release)(uint32_t);
  void (*track_set_enabled)(uint32_t, bool);
  uint32_t (*track_state)(uint32_t);
  uint32_t (*track_kind)(uint32_t);
  SnTrackSettings (*track_settings)(uint32_t);
  uint32_t (*track_add_sink)(uint32_t, SnTrackSink);
  void (*track_remove_sink)(uint32_t, uint32_t);
} SnMediaTracks;

typedef double Matrix[16];

typedef float Affine[6];

typedef float Projective[9];

typedef float ColorMatrix[20];

#ifdef __cplusplus
extern "C" {
#endif // __cplusplus

void sn_core_set_view_measure(SnCore *core, void *context, SnMeasureView measure);

SnCore *sn_core_new(void *context, SnMeasure measure, SnCarets carets);

void sn_core_free(SnCore *core);

bool sn_core_apply(SnCore *core,
                   const uint32_t *words,
                   size_t word_count,
                   const SnStr *strings,
                   size_t string_count);

void sn_core_set_env(SnCore *core, SnEnv env);

void sn_core_set_apple_color(SnCore *core, SnStr name, const uint32_t *values);

void sn_core_set_system_sheet(SnCore *core, SnStr css);

SnStats sn_core_stats(SnCore *core);

bool sn_core_rect(SnCore *core, uint32_t id, float *rect);

bool sn_core_scroll_size(SnCore *core, uint32_t id, float *size);

uint32_t sn_core_hit_test(SnCore *core, float x, float y);

uint8_t sn_core_touch_action(SnCore *core, uint32_t id);

uint32_t sn_core_hit_test_surface(SnCore *core, uint32_t surface, float x, float y);

void sn_core_set_surface(SnCore *core, uint32_t id, float width, const float *insets);

void sn_core_press(SnCore *core, uint32_t id);

SnTapHighlight sn_core_tap_highlight(SnCore *core, uint32_t id);

SnStr sn_core_computed(SnCore *core, uint32_t id, SnStr property);

uint32_t sn_core_tick(SnCore *core, double now);

void sn_core_task(SnCore *core, double start, double end, bool rendering);

void sn_core_background(SnCore *core,
                        uint32_t id,
                        SnStr url,
                        float width,
                        float height,
                        double time);

uint32_t sn_core_frame(SnCore *core, double start, double end);

double sn_core_next_due(SnCore *core);

void sn_core_observe(SnCore *core, double now);

bool sn_core_animating(SnCore *core);

SnStr sn_core_animations(SnCore *core, SnStr request);

SnStr sn_core_text(SnCore *core, SnStr request);

SnFloats sn_core_svg_query(SnCore *core,
                           uint32_t id,
                           uint32_t op,
                           SnStr text,
                           const float *args,
                           size_t arg_count);

SnIds sn_core_query(SnCore *core, uint32_t scope, SnStr selector);

int32_t sn_core_matches(SnCore *core, uint32_t id, SnStr selector, uint32_t scope);

uint32_t sn_core_resizer_at(SnCore *core, uint32_t surface, float x, float y);

uint32_t sn_core_resize_begin(SnCore *core, uint32_t surface, float x, float y);

bool sn_core_resize_from(SnCore *core, uint32_t id, float x, float y);

bool sn_core_resize_move(SnCore *core, float x, float y, float *out);

bool sn_core_set_scroll(SnCore *core, uint32_t id, float x, float y);

bool sn_core_media_matches(SnCore *core, SnStr query, uint32_t scope);

SnFontFaces sn_core_font_faces(SnCore *core);

SnStr sn_core_fonts(SnCore *core);

void sn_core_set_font_status(SnCore *core, uint32_t index, uint8_t status);

void sn_core_set_image(SnCore *core,
                       SnStr url,
                       uint32_t width,
                       uint32_t height,
                       const uint8_t *pixels);

void sn_core_set_image_data(SnCore *core, SnStr url, const uint8_t *data, size_t len);

void sn_core_invalidate_fonts(SnCore *core);

SnStr sn_decode_font(const uint8_t *data, size_t len);

size_t sn_font_data(SnStr url, uint8_t *out, size_t capacity);

void sn_set_local_fonts(SnLocalFontLookup lookup);

size_t sn_local_font(SnStr name, uint8_t *out, size_t capacity, uint32_t *face);

SnIds sn_core_font_coverage(SnCore *core, const uint8_t *data, size_t len);

size_t sn_border_image_pieces(const SnBorderImage *image, float width, float height, float *out);

void sn_layer_tile(const SnLayer *layer, float width, float height, float ratio, float *out);

uint32_t sn_csp_check(SnStr policy, SnStr directive, SnStr url);

SnStr sn_keepalive_next(SnStr state, uint16_t status, SnStr headers);

SnStr sn_updates_run(SnStr request);

size_t sn_font_palette(SnStr program,
                       const uint8_t *table,
                       size_t len,
                       uint32_t *out,
                       size_t capacity);

SnRoundedDashes sn_rounded_dashes(bool dotted,
                                  float thickness,
                                  const float *rect,
                                  const float *radii,
                                  float scale);

SnRoundedDashes sn_contoured_dashes(bool dotted,
                                    float thickness,
                                    const float *rect,
                                    const float *radii,
                                    const float *shapes,
                                    const float *insets,
                                    float scale);

SnContour sn_contour(const float *rect,
                     const float *radii,
                     const float *shapes,
                     const float *insets);

bool sn_dashed_side_clips(uint8_t side,
                          const float *widths,
                          const uint8_t *styles,
                          const uint32_t *colors);

bool sn_border_line(bool dotted,
                    const float *rect,
                    bool horizontal,
                    float scale,
                    SnBorderLine *out);

SnBytes sn_core_a11y_tree(SnCore *core);

SnIds sn_core_a11y_focus_order(SnCore *core);

uint32_t sn_core_a11y_find(SnCore *core, uint32_t start, SnStr key, bool forwards);

SnStr sn_core_a11y_find_keys(void);

SnStr sn_core_a11y_role_name(uint8_t role);

SnStr sn_broken_image(void);

uint32_t sn_ports_attach(SnWake wake, void *context, uint32_t parent);

bool sn_char_upright(uint32_t ch);

void sn_ports_wake(uint32_t runtime);

void sn_ports_detach(uint32_t runtime);

void sn_ports_channel(uint32_t runtime, uint32_t *out);

uint32_t sn_ports_join(uint32_t runtime, SnStr name);

bool sn_ports_post(uint32_t runtime,
                   uint32_t port,
                   SnStr json,
                   SnBytes data,
                   const uint32_t *ports,
                   size_t count);

void sn_ports_start(uint32_t runtime, uint32_t port);

void sn_ports_close(uint32_t runtime, uint32_t port);

bool sn_ports_transfer(uint32_t from, uint32_t port, uint32_t to);

bool sn_ports_next(uint32_t runtime, SnDelivery *out);

bool sn_blobs_register(uint32_t runtime, SnStr url, SnStr kind, SnBytes data);

void sn_blobs_revoke(SnStr url);

bool sn_blobs_read(SnStr url, SnBlob *out);

void sn_canvas_set_text(SnTextPath callback);

void sn_canvas_set_codec(SnImageCodec codec);

void sn_image_sink_fill(SnImageSink *sink,
                        uint32_t width,
                        uint32_t height,
                        const uint8_t *data,
                        size_t len);

SnBytes sn_canvas_run(SnCore *core,
                      const double *commands,
                      size_t count,
                      const SnStr *strings,
                      size_t string_count,
                      SnBytes data);

bool sn_canvas_info(uint32_t id, SnCanvasInfo *out);

uint64_t sn_canvas_read(uint32_t id, uint8_t *target, size_t len);

uint32_t sn_canvas_put_image(uint32_t id,
                             uint32_t width,
                             uint32_t height,
                             const uint8_t *pixels,
                             size_t stride);

uint32_t sn_canvas_put_frame(uint32_t id,
                             uint32_t width,
                             uint32_t height,
                             uint32_t rotation,
                             const uint8_t *pixels,
                             size_t stride);

bool sn_svg_size(const uint8_t *data, size_t len, SnImageSize *out);

bool sn_svg_render(const uint8_t *data,
                   size_t len,
                   float width,
                   float height,
                   uint32_t pixel_width,
                   uint32_t pixel_height,
                   uint8_t *target);

void sn_path_move(SnPathSink *sink, float x, float y);

void sn_path_line(SnPathSink *sink, float x, float y);

void sn_path_quad(SnPathSink *sink, float cx, float cy, float x, float y);

void sn_path_cubic(SnPathSink *sink, float c1x, float c1y, float c2x, float c2y, float x, float y);

void sn_path_close(SnPathSink *sink);

SnCodec *sn_codec_new(uint32_t format, bool decompress);

size_t sn_codec_push(SnCodec *codec, const uint8_t *input, size_t length, bool finish);

const uint8_t *sn_codec_output(const SnCodec *codec);

SnStr sn_codec_error(const SnCodec *codec);

void sn_codec_free(SnCodec *codec);

void sn_core_begin_print(SnCore *core,
                         float width,
                         float height,
                         const float *margins,
                         uint32_t scope);

SnPrintRoot sn_core_print_root(SnCore *core);

SnFloats sn_core_page_geometry(SnCore *core);

SnIds sn_core_page_repeats(SnCore *core);

SnPageMargins sn_core_page_margins(SnCore *core);

void sn_core_end_print(SnCore *core);

SnCommit *sn_core_commit(SnCore *core, bool changes, bool tracks);

void sn_core_request_scroll(SnCore *core, uint32_t id, float x, float y);

size_t sn_commit_scroll_count(const SnCommit *commit);

void sn_commit_scroll(const SnCommit *commit, size_t index, uint32_t *id, float *out);

SnCommit *sn_core_print_commit(SnCore *core);

void sn_commit_free(SnCommit *commit);

SnChanges sn_commit_changes(const SnCommit *commit);

const SnNodeData *sn_commit_node_data(const SnCommit *commit, size_t index);

SnIds sn_commit_stale_captures(const SnCommit *commit);

SnStr sn_commit_wanted_images(const SnCommit *commit);

SnTracks sn_commit_tracks(const SnCommit *commit);

SnBytes sn_commit_a11y(const SnCommit *commit);

bool sn_commit_a11y_full(const SnCommit *commit);

uint32_t sn_commit_body(const SnCommit *commit);

uint8_t sn_commit_viewport_fit(const SnCommit *commit);

uint8_t sn_commit_keyboard_mode(const SnCommit *commit);

SnColor sn_commit_theme_color(const SnCommit *commit);

SnSelection sn_commit_selection(const SnCommit *commit);

void sn_core_set_reader(SnCore *core, bool on);

size_t sn_commit_snap_count(const SnCommit *commit);

const SnSnap *sn_commit_snap(const SnCommit *commit, size_t index, uint32_t *id);

void sn_snap_release(const SnSnap *snap);

bool sn_snap_land(const SnSnap *snap,
                  float x,
                  float y,
                  float dx,
                  float dy,
                  uint32_t *targets,
                  float *out);

void sn_core_snapped(SnCore *core, uint32_t id, const uint32_t *targets);

size_t sn_commit_pin_count(const SnCommit *commit);

const SnPin *sn_commit_pin(const SnCommit *commit, size_t index, uint32_t *id);

void sn_pin_release(const SnPin *pin);

SnIds sn_pin_scrollers(const SnPin *pin);

void sn_pin_shift(const SnPin *pin, const float *offsets, float *out);

SnSvgImage *sn_core_svg_image(SnCore *core, uint32_t id, float width, float height);

SnSvg sn_svg_image_svg(const SnSvgImage *image);

void sn_svg_image_free(SnSvgImage *image);

void sn_node_data_release(const SnNodeData *data);

SnPaint sn_node_data_paint(const SnNodeData *data);

bool sn_node_data_svg_filter(const SnNodeData *data,
                             uint32_t index,
                             float x,
                             float y,
                             float w,
                             float h,
                             uint32_t width,
                             uint32_t height,
                             uint8_t *pixels);

SnTextPaint sn_node_data_text_paint(const SnNodeData *data);

SnSvg sn_node_data_svg(const SnNodeData *data);

SnClip sn_node_data_clip(const SnNodeData *data);

SnMask sn_node_data_mask(const SnNodeData *data);

SnFloats sn_node_data_pieces(const SnNodeData *data);

SnStr sn_node_data_attribute(const SnNodeData *data, SnStr name);

void sn_core_want_hits(SnCore *core);

SnHits *sn_commit_hits(const SnCommit *commit);

void sn_hits_free(SnHits *hits);

SnHit sn_hits_at(const SnHits *hits, uint32_t surface, float x, float y, SnShown shown);

uint32_t sn_canvas_capture(double frame_rate);

bool sn_canvas_capture_push(uint32_t source, uint32_t canvas, int64_t timestamp_us);

void sn_track_adopt(uint32_t track, uint32_t owner);

void sn_tracks_release_owner(uint32_t owner);

uint32_t sn_tracks_live(void);

const SnMediaTracks *sn_media_tracks(void);

uint32_t sn_fake_capture(uint32_t kind,
                         uint32_t width,
                         uint32_t height,
                         double frame_rate,
                         uint32_t sample_rate,
                         uint32_t channels);

bool sn_fake_reconfigure(uint32_t track, uint32_t width, uint32_t height, double frame_rate);

#ifdef __cplusplus
}  // extern "C"
#endif  // __cplusplus

#endif  /* NATIVIUM_H */
