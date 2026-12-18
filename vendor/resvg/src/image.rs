// Copyright 2018 the Resvg Authors
// SPDX-License-Identifier: Apache-2.0 OR MIT

pub fn render(
    image: &usvg::Image,
    transform: tiny_skia::Transform,
    pixmap: &mut tiny_skia::PixmapMut,
) {
    if !image.is_visible() {
        return;
    }

    render_inner(image.kind(), transform, image.rendering_mode(), pixmap);
}

/// Decodes the raster images of a tree.
pub type RasterDecoder = fn(&usvg::ImageKind) -> Option<tiny_skia::Pixmap>;

static RASTER_DECODER: std::sync::OnceLock<RasterDecoder> = std::sync::OnceLock::new();

/// Sets the decoder for raster images, which are skipped until one is set.
pub fn set_raster_decoder(decoder: RasterDecoder) {
    let _ = RASTER_DECODER.set(decoder);
}

pub fn render_inner(
    image_kind: &usvg::ImageKind,
    transform: tiny_skia::Transform,
    rendering_mode: usvg::ImageRendering,
    pixmap: &mut tiny_skia::PixmapMut,
) {
    match image_kind {
        usvg::ImageKind::SVG(tree) => {
            render_vector(tree, transform, pixmap);
        }
        _ => {
            render_raster(image_kind, transform, rendering_mode, pixmap);
        }
    }
}

fn render_vector(
    tree: &usvg::Tree,
    transform: tiny_skia::Transform,
    pixmap: &mut tiny_skia::PixmapMut,
) -> Option<()> {
    let mut sub_pixmap = tiny_skia::Pixmap::new(pixmap.width(), pixmap.height()).unwrap();
    crate::render(tree, transform, &mut sub_pixmap.as_mut());
    pixmap.draw_pixmap(
        0,
        0,
        sub_pixmap.as_ref(),
        &tiny_skia::PixmapPaint::default(),
        tiny_skia::Transform::default(),
        None,
    );

    Some(())
}

fn render_raster(
    image: &usvg::ImageKind,
    transform: tiny_skia::Transform,
    rendering_mode: usvg::ImageRendering,
    pixmap: &mut tiny_skia::PixmapMut,
) -> Option<()> {
    use usvg::ImageRendering;

    let raster = RASTER_DECODER.get()?(image)?;

    let rect = tiny_skia::Size::from_wh(raster.width() as f32, raster.height() as f32)?
        .to_rect(0.0, 0.0)?;

    let quality = match rendering_mode {
        ImageRendering::OptimizeQuality => tiny_skia::FilterQuality::Bicubic,
        ImageRendering::OptimizeSpeed => tiny_skia::FilterQuality::Nearest,
        ImageRendering::Smooth => tiny_skia::FilterQuality::Bilinear,
        ImageRendering::HighQuality => tiny_skia::FilterQuality::Bicubic,
        ImageRendering::CrispEdges => tiny_skia::FilterQuality::Nearest,
        ImageRendering::Pixelated => tiny_skia::FilterQuality::Nearest,
    };

    let pattern = tiny_skia::Pattern::new(
        raster.as_ref(),
        tiny_skia::SpreadMode::Pad,
        quality,
        1.0,
        tiny_skia::Transform::default(),
    );
    let mut paint = tiny_skia::Paint::default();
    paint.shader = pattern;

    pixmap.fill_rect(rect, &paint, transform, None);

    Some(())
}
