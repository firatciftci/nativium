---
title: CSS properties
---

The native core parses every declaration in your styles. If it can't apply a declaration, you get a [compiler warning](compiler-warnings). The web build still applies the declaration, but the native app ignores it, just as a browser ignores a property it doesn't know.

The tables list every property that Chromium ships. For each property, the table generator builds an example of every keyword, type, and function that Chromium's syntax allows and records which ones the native core accepts.

A type in angle brackets (such as `<length-percentage>` or `<color>`) means the core accepts values of that type, including `calc()` where CSS allows it. Properties marked as accepted with no effect parse without a warning but don't change anything on native platforms, usually because the platform handles that behavior itself.

<!-- generated: css-properties -->

## Compositing and Blending

| Property                | Values                                                                                                                                                                                                         | Not supported |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `background-blend-mode` | `<'mix-blend-mode'>`                                                                                                                                                                                           |               |
| `isolation`             | `auto`, `isolate`                                                                                                                                                                                              |               |
| `mix-blend-mode`        | `color`, `color-burn`, `color-dodge`, `darken`, `difference`, `exclusion`, `hard-light`, `hue`, `lighten`, `luminosity`, `multiply`, `normal`, `overlay`, `plus-lighter`, `saturation`, `screen`, `soft-light` |               |

## CSS Anchor Positioning

| Property                 | Values                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Not supported |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `anchor-name`            | `<anchor-name>`, `none`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |               |
| `anchor-scope`           | `<anchor-name>`, `all`, `none`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |               |
| `position-anchor`        | `<anchor-name>`, `auto`, `none`, `normal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |               |
| `position-area`          | `block-end`, `block-start`, `bottom`, `center`, `end`, `inline-end`, `inline-start`, `left`, `none`, `right`, `self-block-end`, `self-block-start`, `self-end`, `self-inline-end`, `self-inline-start`, `self-start`, `self-x-end`, `self-x-start`, `self-y-end`, `self-y-start`, `span-all`, `span-block-end`, `span-block-start`, `span-bottom`, `span-end`, `span-inline-end`, `span-inline-start`, `span-left`, `span-right`, `span-self-block-end`, `span-self-block-start`, `span-self-end`, `span-self-inline-end`, `span-self-inline-start`, `span-self-start`, `span-self-x-end`, `span-self-x-start`, `span-self-y-end`, `span-self-y-start`, `span-start`, `span-top`, `span-x-end`, `span-x-start`, `span-y-end`, `span-y-start`, `start`, `top`, `x-end`, `x-start`, `y-end`, `y-start`                                                                                  |               |
| `position-try`           | Shorthand for `position-try-order`, `position-try-fallbacks`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |               |
| `position-try-fallbacks` | `<dashed-ident>`, `block-end`, `block-start`, `bottom`, `center`, `end`, `flip-block`, `flip-inline`, `flip-start`, `flip-x`, `flip-y`, `inline-end`, `inline-start`, `left`, `none`, `right`, `self-block-end`, `self-block-start`, `self-end`, `self-inline-end`, `self-inline-start`, `self-start`, `self-x-end`, `self-x-start`, `self-y-end`, `self-y-start`, `span-all`, `span-block-end`, `span-block-start`, `span-bottom`, `span-end`, `span-inline-end`, `span-inline-start`, `span-left`, `span-right`, `span-self-block-end`, `span-self-block-start`, `span-self-end`, `span-self-inline-end`, `span-self-inline-start`, `span-self-start`, `span-self-x-end`, `span-self-x-start`, `span-self-y-end`, `span-self-y-start`, `span-start`, `span-top`, `span-x-end`, `span-x-start`, `span-y-end`, `span-y-start`, `start`, `top`, `x-end`, `x-start`, `y-end`, `y-start` |               |
| `position-try-order`     | `most-block-size`, `most-height`, `most-inline-size`, `most-width`, `normal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |               |
| `position-visibility`    | `always`, `anchor-valid`, `anchor-visible`, `no-overflow`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |               |

## CSS Animations

| Property                    | Values                                                                                                                                                                                                                        | Not supported |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `animation`                 | Shorthand for `animation-name`, `animation-duration`, `animation-timing-function`, `animation-delay`, `animation-iteration-count`, `animation-direction`, `animation-fill-mode`, `animation-play-state`, `animation-timeline` |               |
| `animation-composition`     | `accumulate`, `add`, `replace`                                                                                                                                                                                                |               |
| `animation-delay`           | `1s`                                                                                                                                                                                                                          |               |
| `animation-direction`       | `alternate`, `alternate-reverse`, `normal`, `reverse`                                                                                                                                                                         |               |
| `animation-duration`        | `<time>`, `auto`                                                                                                                                                                                                              |               |
| `animation-fill-mode`       | `backwards`, `both`, `forwards`, `none`                                                                                                                                                                                       |               |
| `animation-iteration-count` | `<number>`, `infinite`                                                                                                                                                                                                        |               |
| `animation-name`            | `<custom-ident>`, `<string>`, `none`                                                                                                                                                                                          |               |
| `animation-play-state`      | `paused`, `running`                                                                                                                                                                                                           |               |
| `animation-timeline`        | `<'view-timeline-inset'>`, `<dashed-ident>`, `auto`, `block`, `inline`, `nearest`, `none`, `root`, `scroll()`, `self`, `view()`, `x`, `y`                                                                                     |               |
| `animation-timing-function` | `<easing-function>`                                                                                                                                                                                                           |               |

These properties are not supported:

`animation-trigger`, `timeline-trigger`, `timeline-trigger-activation-range`, `timeline-trigger-activation-range-end`, `timeline-trigger-activation-range-start`, `timeline-trigger-active-range`, `timeline-trigger-active-range-end`, `timeline-trigger-active-range-start`, `timeline-trigger-name`, `timeline-trigger-source`, `trigger-scope`

## CSS Backgrounds and Borders

| Property                     | Values                                                                                                                                                                               | Not supported |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `background`                 | Shorthand for `background-image`, `background-position`, `background-size`, `background-repeat`, `background-attachment`, `background-origin`, `background-clip`, `background-color` |               |
| `background-attachment`      | `fixed`, `local`, `scroll`                                                                                                                                                           |               |
| `background-clip`            | `<visual-box>`, `text`                                                                                                                                                               | `border-area` |
| `background-color`           | `<color>`                                                                                                                                                                            |               |
| `background-image`           | `<image>`, `none`                                                                                                                                                                    |               |
| `background-origin`          | `<visual-box>`                                                                                                                                                                       |               |
| `background-position`        | Shorthand for `background-position-x`, `background-position-y`                                                                                                                       |               |
| `background-position-x`      | `<length-percentage>`, `center`, `left`, `right`                                                                                                                                     |               |
| `background-position-y`      | `<length-percentage>`, `bottom`, `center`, `top`                                                                                                                                     |               |
| `background-repeat`          | `<repeat-style>`                                                                                                                                                                     |               |
| `background-size`            | `<bg-size>`                                                                                                                                                                          |               |
| `border`                     | Shorthand for `border-width`, `border-style`, `border-color`                                                                                                                         |               |
| `border-bottom`              | Shorthand for `border-bottom-width`, `border-bottom-style`, `border-bottom-color`                                                                                                    |               |
| `border-bottom-color`        | `<color>`                                                                                                                                                                            |               |
| `border-bottom-left-radius`  | `<border-radius>`                                                                                                                                                                    |               |
| `border-bottom-right-radius` | `<border-radius>`                                                                                                                                                                    |               |
| `border-bottom-style`        | `<line-style>`                                                                                                                                                                       |               |
| `border-bottom-width`        | `<line-width>`                                                                                                                                                                       |               |
| `border-color`               | Shorthand for `border-top-color`, `border-right-color`, `border-bottom-color`, `border-left-color`                                                                                   |               |
| `border-image`               | Shorthand for `border-image-source`, `border-image-slice`, `border-image-width`, `border-image-outset`, `border-image-repeat`                                                        |               |
| `border-image-outset`        | `<length>`, `<number>`                                                                                                                                                               |               |
| `border-image-repeat`        | `repeat`, `round`, `space`, `stretch`                                                                                                                                                |               |
| `border-image-slice`         | `<number>`, `<percentage>`, `fill`                                                                                                                                                   |               |
| `border-image-source`        | `<image>`, `none`                                                                                                                                                                    |               |
| `border-image-width`         | `<length-percentage>`, `<number>`, `auto`                                                                                                                                            |               |
| `border-left`                | Shorthand for `border-left-width`, `border-left-style`, `border-left-color`                                                                                                          |               |
| `border-left-color`          | `<color>`                                                                                                                                                                            |               |
| `border-left-style`          | `<line-style>`                                                                                                                                                                       |               |
| `border-left-width`          | `<line-width>`                                                                                                                                                                       |               |
| `border-radius`              | Shorthand for `border-top-left-radius`, `border-top-right-radius`, `border-bottom-right-radius`, `border-bottom-left-radius`                                                         |               |
| `border-right`               | Shorthand for `border-right-width`, `border-right-style`, `border-right-color`                                                                                                       |               |
| `border-right-color`         | `<color>`                                                                                                                                                                            |               |
| `border-right-style`         | `<line-style>`                                                                                                                                                                       |               |
| `border-right-width`         | `<line-width>`                                                                                                                                                                       |               |
| `border-style`               | Shorthand for `border-top-style`, `border-right-style`, `border-bottom-style`, `border-left-style`                                                                                   |               |
| `border-top`                 | Shorthand for `border-top-width`, `border-top-style`, `border-top-color`                                                                                                             |               |
| `border-top-color`           | `<color>`                                                                                                                                                                            |               |
| `border-top-left-radius`     | `<border-radius>`                                                                                                                                                                    |               |
| `border-top-right-radius`    | `<border-radius>`                                                                                                                                                                    |               |
| `border-top-style`           | `<line-style>`                                                                                                                                                                       |               |
| `border-top-width`           | `<line-width>`                                                                                                                                                                       |               |
| `border-width`               | Shorthand for `border-top-width`, `border-right-width`, `border-bottom-width`, `border-left-width`                                                                                   |               |
| `box-shadow`                 | `1px 1px`                                                                                                                                                                            |               |
| `corner-block-end-shape`     | Shorthand for `corner-end-start-shape`, `corner-end-end-shape`                                                                                                                       |               |
| `corner-block-start-shape`   | Shorthand for `corner-start-start-shape`, `corner-start-end-shape`                                                                                                                   |               |
| `corner-bottom-left-shape`   | `<corner-shape-value>`                                                                                                                                                               |               |
| `corner-bottom-right-shape`  | `<corner-shape-value>`                                                                                                                                                               |               |
| `corner-bottom-shape`        | Shorthand for `corner-bottom-left-shape`, `corner-bottom-right-shape`                                                                                                                |               |
| `corner-end-end-shape`       | `<corner-shape-value>`                                                                                                                                                               |               |
| `corner-end-start-shape`     | `<corner-shape-value>`                                                                                                                                                               |               |
| `corner-inline-end-shape`    | Shorthand for `corner-start-end-shape`, `corner-end-end-shape`                                                                                                                       |               |
| `corner-inline-start-shape`  | Shorthand for `corner-start-start-shape`, `corner-end-start-shape`                                                                                                                   |               |
| `corner-left-shape`          | Shorthand for `corner-top-left-shape`, `corner-bottom-left-shape`                                                                                                                    |               |
| `corner-right-shape`         | Shorthand for `corner-top-right-shape`, `corner-bottom-right-shape`                                                                                                                  |               |
| `corner-shape`               | Shorthand for `corner-top-left-shape`, `corner-top-right-shape`, `corner-bottom-right-shape`, `corner-bottom-left-shape`                                                             |               |
| `corner-start-end-shape`     | `<corner-shape-value>`                                                                                                                                                               |               |
| `corner-start-start-shape`   | `<corner-shape-value>`                                                                                                                                                               |               |
| `corner-top-left-shape`      | `<corner-shape-value>`                                                                                                                                                               |               |
| `corner-top-right-shape`     | `<corner-shape-value>`                                                                                                                                                               |               |
| `corner-top-shape`           | Shorthand for `corner-top-left-shape`, `corner-top-right-shape`                                                                                                                      |               |

These properties are not supported:

`border-shape`

## CSS Basic User Interface

| Property         | Values                                                                                                                                                   | Not supported |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `accent-color`   | `<color>`, `auto`                                                                                                                                        |               |
| `appearance`     | `auto`, `button`, `checkbox`, `listbox`, `menulist`, `menulist-button`, `meter`, `none`, `progress-bar`, `radio`, `searchfield`, `textarea`, `textfield` | `base-select` |
| `caret-color`    | `<color>`, `auto`                                                                                                                                        |               |
| `cursor`         | Accepted, with no effect                                                                                                                                 |               |
| `field-sizing`   | `content`, `fixed`                                                                                                                                       |               |
| `outline`        | Shorthand for `outline-width`, `outline-style`, `outline-color`                                                                                          |               |
| `outline-color`  | `<'border-top-color'>`                                                                                                                                   |               |
| `outline-offset` | `<length>`                                                                                                                                               |               |
| `outline-style`  | `auto`, `dashed`, `dotted`, `double`, `groove`, `inset`, `none`, `outset`, `ridge`, `solid`                                                              |               |
| `outline-width`  | `<line-width>`                                                                                                                                           |               |
| `pointer-events` | `all`, `auto`, `bounding-box`, `fill`, `none`, `painted`, `stroke`, `visible`, `visibleFill`, `visiblePainted`, `visibleStroke`                          |               |
| `resize`         | `block`, `both`, `horizontal`, `inline`, `none`, `vertical`                                                                                              |               |
| `user-select`    | `all`, `auto`, `none`, `text`                                                                                                                            |               |

These properties are not supported:

`caret-animation`, `caret-shape`, `interactivity`, `interest-delay`, `interest-delay-end`, `interest-delay-start`

## CSS Box Alignment

| Property        | Values                                                                                                                    | Not supported |
| --------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `gap`           | Shorthand for `row-gap`, `column-gap`                                                                                     |               |
| `justify-items` | `<baseline-position>`, `<overflow-position>`, `<self-position>`, `center`, `left`, `legacy`, `normal`, `right`, `stretch` |               |
| `justify-self`  | `<baseline-position>`, `<self-position>`, `anchor-center`, `auto`, `left`, `normal`, `right`, `stretch`                   |               |
| `place-content` | Shorthand for `align-content`, `justify-content`                                                                          |               |
| `place-items`   | Shorthand for `align-items`, `justify-items`                                                                              |               |
| `place-self`    | Shorthand for `align-self`, `justify-self`                                                                                |               |
| `row-gap`       | `<length-percentage>`, `<line-width>`, `normal`                                                                           |               |

## CSS Box Model

| Property         | Values                                                                         | Not supported |
| ---------------- | ------------------------------------------------------------------------------ | ------------- |
| `margin`         | Shorthand for `margin-top`, `margin-right`, `margin-bottom`, `margin-left`     |               |
| `margin-bottom`  | `<anchor-size()>`, `<length-percentage>`, `auto`                               |               |
| `margin-left`    | `<anchor-size()>`, `<length-percentage>`, `auto`                               |               |
| `margin-right`   | `<anchor-size()>`, `<length-percentage>`, `auto`                               |               |
| `margin-top`     | `<anchor-size()>`, `<length-percentage>`, `auto`                               |               |
| `padding`        | Shorthand for `padding-top`, `padding-right`, `padding-bottom`, `padding-left` |               |
| `padding-bottom` | `<length-percentage>`                                                          |               |
| `padding-left`   | `<length-percentage>`                                                          |               |
| `padding-right`  | `<length-percentage>`                                                          |               |
| `padding-top`    | `<length-percentage>`                                                          |               |

These properties are not supported:

`margin-trim`

## CSS Box Sizing

| Property                        | Values                                                              | Not supported |
| ------------------------------- | ------------------------------------------------------------------- | ------------- |
| `aspect-ratio`                  | `<number>`, `auto`                                                  |               |
| `box-sizing`                    | `border-box`, `content-box`                                         |               |
| `contain-intrinsic-block-size`  | `<length>`, `auto`, `none`                                          |               |
| `contain-intrinsic-height`      | `<length>`, `auto`, `none`                                          |               |
| `contain-intrinsic-inline-size` | `<length>`, `auto`, `none`                                          |               |
| `contain-intrinsic-size`        | Shorthand for `contain-intrinsic-width`, `contain-intrinsic-height` |               |
| `contain-intrinsic-width`       | `<length>`, `auto`, `none`                                          |               |
| `height`                        | `<anchor-size()>`, `auto`                                           |               |
| `max-height`                    | `<anchor-size()>`, `none`                                           |               |
| `max-width`                     | `<anchor-size()>`, `none`                                           |               |
| `min-height`                    | `<anchor-size()>`, `auto`                                           |               |
| `min-width`                     | `<anchor-size()>`, `auto`                                           |               |
| `size`                          | Shorthand for `width`, `height`                                     |               |
| `width`                         | `<anchor-size()>`, `auto`                                           |               |

These properties are not supported:

`frame-sizing`

## CSS Cascading and Inheritance

| Property | Values    | Not supported |
| -------- | --------- | ------------- |
| `all`    | `initial` | `revert-rule` |

## CSS Color

| Property              | Values                                              | Not supported |
| --------------------- | --------------------------------------------------- | ------------- |
| `color`               | `<color>`                                           |               |
| `color-scheme`        | `<custom-ident>`, `dark`, `light`, `normal`, `only` |               |
| `forced-color-adjust` | `auto`, `none`, `preserve-parent-color`             |               |
| `opacity`             | `<number>`, `<percentage>`                          |               |
| `print-color-adjust`  | `economy`, `exact`                                  |               |

These properties are not supported:

`dynamic-range-limit`

## CSS Conditional Rules

| Property         | Values                                           | Not supported  |
| ---------------- | ------------------------------------------------ | -------------- |
| `container`      | Shorthand for `container-name`, `container-type` |                |
| `container-name` | `<custom-ident>`, `none`                         |                |
| `container-type` | `inline-size`, `normal`, `size`                  | `scroll-state` |

## CSS Containment

| Property             | Values                                                                         | Not supported |
| -------------------- | ------------------------------------------------------------------------------ | ------------- |
| `contain`            | `content`, `inline-size`, `layout`, `none`, `paint`, `size`, `strict`, `style` |               |
| `content-visibility` | `auto`, `hidden`, `visible`                                                    |               |

## CSS Display

| Property        | Values                                                                                                                                                                                                                                                                                                                               | Not supported |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `display`       | `block`, `contents`, `flex`, `flow`, `flow-root`, `grid`, `inline`, `inline-block`, `inline-flex`, `inline-grid`, `inline-table`, `list-item`, `none`, `ruby`, `ruby-text`, `table`, `table-caption`, `table-cell`, `table-column`, `table-column-group`, `table-footer-group`, `table-header-group`, `table-row`, `table-row-group` | `math`        |
| `order`         | `<integer>`                                                                                                                                                                                                                                                                                                                          |               |
| `reading-flow`  | `flex-flow`, `flex-visual`, `grid-columns`, `grid-order`, `grid-rows`, `normal`, `source-order`                                                                                                                                                                                                                                      |               |
| `reading-order` | `<integer>`                                                                                                                                                                                                                                                                                                                          |               |

## CSS Flexible Box Layout

| Property          | Values                                                                                                 | Not supported |
| ----------------- | ------------------------------------------------------------------------------------------------------ | ------------- |
| `align-content`   | `<baseline-position>`, `<content-distribution>`, `<content-position>`, `<overflow-position>`, `normal` |               |
| `align-items`     | `<baseline-position>`, `<overflow-position>`, `<self-position>`, `normal`, `stretch`                   |               |
| `align-self`      | `<baseline-position>`, `<self-position>`, `anchor-center`, `auto`, `normal`, `stretch`                 |               |
| `flex`            | Shorthand for `flex-grow`, `flex-shrink`, `flex-basis`                                                 |               |
| `flex-basis`      | `<'width'>`, `content`                                                                                 |               |
| `flex-direction`  | `column`, `column-reverse`, `row`, `row-reverse`                                                       |               |
| `flex-flow`       | Shorthand for `flex-direction`, `flex-wrap`                                                            |               |
| `flex-grow`       | `<number>`                                                                                             |               |
| `flex-shrink`     | `<number>`                                                                                             |               |
| `flex-wrap`       | `nowrap`, `wrap`, `wrap-reverse`                                                                       | `balance`     |
| `justify-content` | `<content-distribution>`, `<content-position>`, `<overflow-position>`, `left`, `normal`, `right`       |               |

These properties are not supported:

`flex-line-count`

## CSS Fonts

| Property                    | Values                                                                                                                                                                                                 | Not supported |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `font`                      | Shorthand for `font-style`, `font-variant`, `font-weight`, `font-stretch`, `font-size`, `line-height`, `font-family`                                                                                   |               |
| `font-family`               | `<custom-ident>`, `<string>`, `cursive`, `fantasy`, `math`, `monospace`, `sans-serif`, `serif`, `system-ui`, `ui-monospace`, `ui-rounded`, `ui-sans-serif`, `ui-serif`                                 |               |
| `font-feature-settings`     | `<integer>`, `normal`, `off`, `on`                                                                                                                                                                     |               |
| `font-kerning`              | `auto`, `none`, `normal`                                                                                                                                                                               |               |
| `font-language-override`    | `<string>`, `normal`                                                                                                                                                                                   |               |
| `font-optical-sizing`       | `auto`, `none`                                                                                                                                                                                         |               |
| `font-palette`              | `<dashed-ident>`, `dark`, `light`, `normal`                                                                                                                                                            |               |
| `font-size`                 | `<length-percentage>`, `large`, `larger`, `math`, `medium`, `small`, `smaller`, `x-large`, `x-small`, `xx-large`, `xx-small`, `xxx-large`                                                              |               |
| `font-size-adjust`          | `<number>`, `cap-height`, `ch-width`, `ex-height`, `from-font`, `ic-height`, `ic-width`, `none`                                                                                                        |               |
| `font-stretch`              | `normal`                                                                                                                                                                                               |               |
| `font-style`                | `<angle>`, `italic`, `normal`, `oblique`                                                                                                                                                               |               |
| `font-synthesis`            | Shorthand for `font-synthesis-weight`, `font-synthesis-style`, `font-synthesis-small-caps`                                                                                                             |               |
| `font-synthesis-small-caps` | `auto`, `none`                                                                                                                                                                                         |               |
| `font-synthesis-style`      | `auto`, `none`                                                                                                                                                                                         |               |
| `font-synthesis-weight`     | `auto`, `none`                                                                                                                                                                                         |               |
| `font-variant`              | Shorthand for `font-variant-ligatures`, `font-variant-caps`, `font-variant-alternates`, `font-variant-numeric`, `font-variant-east-asian`, `font-variant-position`, `font-variant-emoji`               |               |
| `font-variant-alternates`   | `<ident>`, `annotation()`, `character-variant()`, `historical-forms`, `normal`, `ornaments()`, `styleset()`, `stylistic()`, `swash()`                                                                  |               |
| `font-variant-caps`         | `all-petite-caps`, `all-small-caps`, `normal`, `petite-caps`, `small-caps`, `titling-caps`, `unicase`                                                                                                  |               |
| `font-variant-east-asian`   | `full-width`, `jis04`, `jis78`, `jis83`, `jis90`, `normal`, `proportional-width`, `ruby`, `simplified`, `traditional`                                                                                  |               |
| `font-variant-emoji`        | `emoji`, `normal`, `text`, `unicode`                                                                                                                                                                   |               |
| `font-variant-ligatures`    | `common-ligatures`, `contextual`, `discretionary-ligatures`, `historical-ligatures`, `no-common-ligatures`, `no-contextual`, `no-discretionary-ligatures`, `no-historical-ligatures`, `none`, `normal` |               |
| `font-variant-numeric`      | `diagonal-fractions`, `lining-nums`, `normal`, `oldstyle-nums`, `ordinal`, `proportional-nums`, `slashed-zero`, `stacked-fractions`, `tabular-nums`                                                    |               |
| `font-variant-position`     | `normal`, `sub`, `super`                                                                                                                                                                               |               |
| `font-variation-settings`   | `<number>`, `normal`                                                                                                                                                                                   |               |
| `font-weight`               | `<number>`, `bold`, `bolder`, `lighter`, `normal`                                                                                                                                                      |               |

## CSS Fragmentation

| Property               | Values                                                                                             | Not supported |
| ---------------------- | -------------------------------------------------------------------------------------------------- | ------------- |
| `box-decoration-break` | `clone`, `slice`                                                                                   |               |
| `break-after`          | `auto`, `avoid`, `avoid-column`, `avoid-page`, `column`, `left`, `page`, `recto`, `right`, `verso` |               |
| `break-before`         | `auto`, `avoid`, `avoid-column`, `avoid-page`, `column`, `left`, `page`, `recto`, `right`, `verso` |               |
| `break-inside`         | `auto`, `avoid`, `avoid-column`, `avoid-page`                                                      |               |
| `orphans`              | `<integer>`                                                                                        |               |
| `widows`               | `<integer>`                                                                                        |               |

## CSS Generated Content

| Property  | Values                                                                                                                                               | Not supported |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `content` | `<counter-name>`, `<image>`, `<string>`, `close-quote`, `counter()`, `counters()`, `no-close-quote`, `no-open-quote`, `none`, `normal`, `open-quote` |               |
| `quotes`  | `<string>`, `auto`, `none`                                                                                                                           |               |

## CSS Grid Layout

| Property                | Values                                                                                                                                                                                                                                                 | Not supported |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `grid`                  | Shorthand for `grid-template-rows`, `grid-template-columns`, `grid-template-areas`, `grid-auto-rows`, `grid-auto-columns`, `grid-auto-flow`                                                                                                            |               |
| `grid-area`             | Shorthand for `grid-row-start`, `grid-column-start`, `grid-row-end`, `grid-column-end`                                                                                                                                                                 |               |
| `grid-auto-columns`     | `<track-size>`                                                                                                                                                                                                                                         |               |
| `grid-auto-flow`        | `column`, `dense`, `row`                                                                                                                                                                                                                               |               |
| `grid-auto-rows`        | `<track-size>`                                                                                                                                                                                                                                         |               |
| `grid-column`           | Shorthand for `grid-column-start`, `grid-column-end`                                                                                                                                                                                                   |               |
| `grid-column-end`       | `<grid-line>`                                                                                                                                                                                                                                          |               |
| `grid-column-gap`       | `normal`                                                                                                                                                                                                                                               |               |
| `grid-column-start`     | `<grid-line>`                                                                                                                                                                                                                                          |               |
| `grid-gap`              | Shorthand for `row-gap`, `column-gap`                                                                                                                                                                                                                  |               |
| `grid-row`              | Shorthand for `grid-row-start`, `grid-row-end`                                                                                                                                                                                                         |               |
| `grid-row-end`          | `<grid-line>`                                                                                                                                                                                                                                          |               |
| `grid-row-gap`          | `normal`                                                                                                                                                                                                                                               |               |
| `grid-row-start`        | `<grid-line>`                                                                                                                                                                                                                                          |               |
| `grid-template`         | Shorthand for `grid-template-rows`, `grid-template-columns`, `grid-template-areas`                                                                                                                                                                     |               |
| `grid-template-areas`   | `<string>`, `none`                                                                                                                                                                                                                                     |               |
| `grid-template-columns` | `<custom-ident>`, `<fixed-breadth>`, `<flex>`, `<inflexible-breadth>`, `<integer>`, `<length-percentage>`, `<track-breadth>`, `<track-size>`, `auto`, `auto-fill`, `auto-fit`, `max-content`, `min-content`, `minmax()`, `none`, `repeat()`, `subgrid` |               |
| `grid-template-rows`    | `<custom-ident>`, `<fixed-breadth>`, `<flex>`, `<inflexible-breadth>`, `<integer>`, `<length-percentage>`, `<track-breadth>`, `<track-size>`, `auto`, `auto-fill`, `auto-fit`, `max-content`, `min-content`, `minmax()`, `none`, `repeat()`, `subgrid` |               |

## CSS Images

| Property            | Values                                           | Not supported |
| ------------------- | ------------------------------------------------ | ------------- |
| `image-orientation` | `from-image`, `none`                             |               |
| `image-rendering`   | `auto`, `crisp-edges`, `pixelated`               |               |
| `object-fit`        | `contain`, `cover`, `fill`, `none`, `scale-down` |               |
| `object-position`   | `<position>`                                     |               |

These properties are not supported:

`object-view-box`

## CSS Inline

| Property             | Values                                                                                  | Not supported |
| -------------------- | --------------------------------------------------------------------------------------- | ------------- |
| `alignment-baseline` | `alphabetic`, `baseline`, `central`, `hanging`, `ideographic`, `mathematical`, `middle` |               |
| `baseline-shift`     | `<length-percentage>`, `sub`, `super`                                                   |               |
| `baseline-source`    | `auto`, `first`, `last`                                                                 |               |
| `initial-letter`     | `<integer>`, `<number>`, `drop`, `normal`, `raise`                                      |               |
| `line-height`        | `<length-percentage>`, `<number>`, `normal`                                             |               |
| `text-box`           | `<'text-box-edge'>`, `<'text-box-trim'>`, `normal`                                      |               |
| `text-box-edge`      | `alphabetic`, `auto`, `cap`, `ex`, `text`                                               |               |
| `text-box-trim`      | `none`, `trim-both`, `trim-end`, `trim-start`                                           |               |
| `vertical-align`     | Shorthand for `alignment-baseline`, `baseline-shift`, `baseline-source`                 |               |

## CSS Lists and Counters

| Property              | Values                                                                     | Not supported                              |
| --------------------- | -------------------------------------------------------------------------- | ------------------------------------------ |
| `counter-increment`   | `<counter-name>`, `<integer>`, `none`                                      |                                            |
| `counter-reset`       | `<counter-name>`, `<integer>`, `none`                                      |                                            |
| `counter-set`         | `<counter-name>`, `<integer>`, `none`                                      |                                            |
| `list-style`          | Shorthand for `list-style-type`, `list-style-position`, `list-style-image` |                                            |
| `list-style-image`    | `<image>`, `none`                                                          |                                            |
| `list-style-position` | `inside`, `outside`                                                        |                                            |
| `list-style-type`     | `<custom-ident>`, `<string>`, `none`                                       | `cyclic`, `fixed`, `symbolic`, `symbols()` |

## CSS Logical Properties and Values

| Property                    | Values                                                                                              | Not supported |
| --------------------------- | --------------------------------------------------------------------------------------------------- | ------------- |
| `block-size`                | `<anchor-size()>`, `auto`                                                                           |               |
| `border-block`              | Shorthand for `border-block-start`, `border-block-end`                                              |               |
| `border-block-color`        | Shorthand for `border-block-start-color`, `border-block-end-color`                                  |               |
| `border-block-end`          | Shorthand for `border-block-end-width`, `border-block-end-style`, `border-block-end-color`          |               |
| `border-block-end-color`    | `<color>`                                                                                           |               |
| `border-block-end-style`    | `<line-style>`                                                                                      |               |
| `border-block-end-width`    | `<line-width>`                                                                                      |               |
| `border-block-start`        | Shorthand for `border-block-start-width`, `border-block-start-style`, `border-block-start-color`    |               |
| `border-block-start-color`  | `<color>`                                                                                           |               |
| `border-block-start-style`  | `<line-style>`                                                                                      |               |
| `border-block-start-width`  | `<line-width>`                                                                                      |               |
| `border-block-style`        | Shorthand for `border-block-start-style`, `border-block-end-style`                                  |               |
| `border-block-width`        | Shorthand for `border-block-start-width`, `border-block-end-width`                                  |               |
| `border-end-end-radius`     | `<border-radius>`                                                                                   |               |
| `border-end-start-radius`   | `<border-radius>`                                                                                   |               |
| `border-inline`             | Shorthand for `border-inline-start`, `border-inline-end`                                            |               |
| `border-inline-color`       | Shorthand for `border-inline-start-color`, `border-inline-end-color`                                |               |
| `border-inline-end`         | Shorthand for `border-inline-end-width`, `border-inline-end-style`, `border-inline-end-color`       |               |
| `border-inline-end-color`   | `<color>`                                                                                           |               |
| `border-inline-end-style`   | `<line-style>`                                                                                      |               |
| `border-inline-end-width`   | `<line-width>`                                                                                      |               |
| `border-inline-start`       | Shorthand for `border-inline-start-width`, `border-inline-start-style`, `border-inline-start-color` |               |
| `border-inline-start-color` | `<color>`                                                                                           |               |
| `border-inline-start-style` | `<line-style>`                                                                                      |               |
| `border-inline-start-width` | `<line-width>`                                                                                      |               |
| `border-inline-style`       | Shorthand for `border-inline-start-style`, `border-inline-end-style`                                |               |
| `border-inline-width`       | Shorthand for `border-inline-start-width`, `border-inline-end-width`                                |               |
| `border-start-end-radius`   | `<border-radius>`                                                                                   |               |
| `border-start-start-radius` | `<border-radius>`                                                                                   |               |
| `inline-size`               | `<anchor-size()>`, `auto`                                                                           |               |
| `margin-block`              | Shorthand for `margin-block-start`, `margin-block-end`                                              |               |
| `margin-block-end`          | `<'margin-top'>`                                                                                    |               |
| `margin-block-start`        | `<'margin-top'>`                                                                                    |               |
| `margin-inline`             | Shorthand for `margin-inline-start`, `margin-inline-end`                                            |               |
| `margin-inline-end`         | `<'margin-top'>`                                                                                    |               |
| `margin-inline-start`       | `<'margin-top'>`                                                                                    |               |
| `max-block-size`            | `<anchor-size()>`, `none`                                                                           |               |
| `max-inline-size`           | `<anchor-size()>`, `none`                                                                           |               |
| `min-block-size`            | `<anchor-size()>`, `auto`                                                                           |               |
| `min-inline-size`           | `<anchor-size()>`, `auto`                                                                           |               |
| `padding-block`             | Shorthand for `padding-block-start`, `padding-block-end`                                            |               |
| `padding-block-end`         | `<'padding-top'>`                                                                                   |               |
| `padding-block-start`       | `<'padding-top'>`                                                                                   |               |
| `padding-inline`            | Shorthand for `padding-inline-start`, `padding-inline-end`                                          |               |
| `padding-inline-end`        | `<'padding-top'>`                                                                                   |               |
| `padding-inline-start`      | `<'padding-top'>`                                                                                   |               |

## CSS Masking

| Property         | Values                                                                                                                             | Not supported |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `clip`           | `<length-percentage>`, `auto`, `rect()`                                                                                            |               |
| `clip-path`      | `<basic-shape>`, `<string>`, `<visual-box>`, `fill-box`, `margin-box`, `none`, `stroke-box`, `url()`, `view-box`                   |               |
| `clip-rule`      | `evenodd`, `nonzero`                                                                                                               |               |
| `mask`           | Shorthand for `mask-image`, `mask-position`, `mask-size`, `mask-repeat`, `mask-origin`, `mask-clip`, `mask-composite`, `mask-mode` |               |
| `mask-clip`      | `<coord-box>`, `no-clip`                                                                                                           |               |
| `mask-composite` | `add`, `exclude`, `intersect`, `subtract`                                                                                          |               |
| `mask-image`     | `<image>`, `<url()>`, `none`                                                                                                       |               |
| `mask-mode`      | `alpha`, `luminance`, `match-source`                                                                                               |               |
| `mask-origin`    | `<coord-box>`                                                                                                                      |               |
| `mask-position`  | `<position>`                                                                                                                       |               |
| `mask-repeat`    | `<repeat-style>`                                                                                                                   |               |
| `mask-size`      | `<bg-size>`                                                                                                                        |               |
| `mask-type`      | `alpha`, `luminance`                                                                                                               |               |

## CSS Mobile Text Size Adjustment

| Property           | Values                   | Not supported |
| ------------------ | ------------------------ | ------------- |
| `text-size-adjust` | Accepted, with no effect |               |

## CSS Multi-column Layout

| Property            | Values                                                                      | Not supported           |
| ------------------- | --------------------------------------------------------------------------- | ----------------------- |
| `column-count`      | `<integer>`, `auto`                                                         |                         |
| `column-fill`       | `auto`, `balance`                                                           |                         |
| `column-gap`        | `<length-percentage>`, `<line-width>`, `normal`                             |                         |
| `column-height`     | `<length>`, `auto`                                                          |                         |
| `column-rule`       | Shorthand for `column-rule-width`, `column-rule-style`, `column-rule-color` |                         |
| `column-rule-color` | `<color>`                                                                   | `<integer>`, `repeat()` |
| `column-rule-style` | `<line-style>`                                                              | `<integer>`, `repeat()` |
| `column-rule-width` | `<line-width>`                                                              | `<integer>`, `repeat()` |
| `column-span`       | `all`, `none`                                                               |                         |
| `column-width`      | `auto`                                                                      |                         |
| `column-wrap`       | `auto`, `nowrap`, `wrap`                                                    |                         |
| `columns`           | Shorthand for `column-width`, `column-count`, `column-height`               |                         |

These properties are not supported:

`column-rule-break`, `column-rule-inset`, `column-rule-inset-cap`, `column-rule-inset-cap-end`, `column-rule-inset-cap-start`, `column-rule-inset-end`, `column-rule-inset-junction`, `column-rule-inset-junction-end`, `column-rule-inset-junction-start`, `column-rule-inset-start`, `column-rule-visibility-items`, `row-rule`, `row-rule-break`, `row-rule-color`, `row-rule-inset`, `row-rule-inset-cap`, `row-rule-inset-cap-end`, `row-rule-inset-cap-start`, `row-rule-inset-end`, `row-rule-inset-junction`, `row-rule-inset-junction-end`, `row-rule-inset-junction-start`, `row-rule-inset-start`, `row-rule-style`, `row-rule-visibility-items`, `row-rule-width`, `rule`, `rule-break`, `rule-color`, `rule-inset`, `rule-inset-cap`, `rule-inset-end`, `rule-inset-junction`, `rule-inset-start`, `rule-overlap`, `rule-style`, `rule-visibility-items`, `rule-width`

## CSS Overflow

| Property               | Values                                        | Not supported |
| ---------------------- | --------------------------------------------- | ------------- |
| `-webkit-line-clamp`   | `none`                                        |               |
| `overflow`             | Shorthand for `overflow-x`, `overflow-y`      |               |
| `overflow-block`       | `auto`, `clip`, `hidden`, `scroll`, `visible` |               |
| `overflow-clip-margin` | `content-box`                                 |               |
| `overflow-inline`      | `auto`, `clip`, `hidden`, `scroll`, `visible` |               |
| `overflow-x`           | `auto`, `clip`, `hidden`, `scroll`, `visible` |               |
| `overflow-y`           | `auto`, `clip`, `hidden`, `scroll`, `visible` |               |
| `scroll-behavior`      | `auto`, `smooth`                              |               |
| `scroll-marker-group`  | `after`, `before`, `none`                     |               |
| `scroll-target-group`  | `auto`, `none`                                |               |
| `scrollbar-gutter`     | `auto`, `both-edges`, `stable`                |               |
| `text-overflow`        | `<string>`, `clip`, `ellipsis`                |               |

These properties are not supported:

`scroll-axis-lock`

## CSS Overscroll Behavior

| Property                     | Values                                                         | Not supported |
| ---------------------------- | -------------------------------------------------------------- | ------------- |
| `overscroll-behavior`        | Shorthand for `overscroll-behavior-x`, `overscroll-behavior-y` |               |
| `overscroll-behavior-block`  | `auto`, `contain`, `none`                                      | `chain`       |
| `overscroll-behavior-inline` | `auto`, `contain`, `none`                                      | `chain`       |
| `overscroll-behavior-x`      | `auto`, `contain`, `none`                                      | `chain`       |
| `overscroll-behavior-y`      | `auto`, `contain`, `none`                                      | `chain`       |

## CSS Paged Media

| Property            | Values                                     | Not supported |
| ------------------- | ------------------------------------------ | ------------- |
| `page`              | `<custom-ident>`, `auto`                   |               |
| `page-break-after`  | `always`, `auto`, `avoid`, `left`, `right` |               |
| `page-break-before` | `always`, `auto`, `avoid`, `left`, `right` |               |
| `page-break-inside` | `auto`, `avoid`                            |               |

## CSS Positioned Layout

| Property             | Values                                                         | Not supported |
| -------------------- | -------------------------------------------------------------- | ------------- |
| `bottom`             | `<anchor-size()>`, `<anchor()>`, `<length-percentage>`, `auto` |               |
| `clear`              | `both`, `inline-end`, `inline-start`, `left`, `none`, `right`  |               |
| `float`              | `inline-end`, `inline-start`, `left`, `none`, `right`          |               |
| `inset`              | Shorthand for `top`, `right`, `bottom`, `left`                 |               |
| `inset-block`        | Shorthand for `inset-block-start`, `inset-block-end`           |               |
| `inset-block-end`    | `<length-percentage>`, `auto`                                  |               |
| `inset-block-start`  | `<length-percentage>`, `auto`                                  |               |
| `inset-inline`       | Shorthand for `inset-inline-start`, `inset-inline-end`         |               |
| `inset-inline-end`   | `<length-percentage>`, `auto`                                  |               |
| `inset-inline-start` | `<length-percentage>`, `auto`                                  |               |
| `left`               | `<anchor-size()>`, `<anchor()>`, `<length-percentage>`, `auto` |               |
| `overlay`            | `auto`, `none`                                                 |               |
| `position`           | `absolute`, `fixed`, `relative`, `static`, `sticky`            |               |
| `right`              | `<anchor-size()>`, `<anchor()>`, `<length-percentage>`, `auto` |               |
| `top`                | `<anchor-size()>`, `<anchor()>`, `<length-percentage>`, `auto` |               |
| `z-index`            | `<integer>`, `auto`                                            |               |

## CSS Ruby

| Property        | Values                                             | Not supported |
| --------------- | -------------------------------------------------- | ------------- |
| `ruby-align`    | `center`, `space-around`, `space-between`, `start` |               |
| `ruby-overhang` | `auto`, `spaces`                                   |               |
| `ruby-position` | `over`, `under`                                    |               |

## CSS Scroll Anchoring

| Property          | Values         | Not supported |
| ----------------- | -------------- | ------------- |
| `overflow-anchor` | `auto`, `none` |               |

## CSS Scroll Snap

| Property                      | Values                                                                                                     | Not supported |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------- |
| `scroll-margin`               | Shorthand for `scroll-margin-top`, `scroll-margin-right`, `scroll-margin-bottom`, `scroll-margin-left`     |               |
| `scroll-margin-block`         | Shorthand for `scroll-margin-block-start`, `scroll-margin-block-end`                                       |               |
| `scroll-margin-block-end`     | `<length>`                                                                                                 |               |
| `scroll-margin-block-start`   | `<length>`                                                                                                 |               |
| `scroll-margin-bottom`        | `<length>`                                                                                                 |               |
| `scroll-margin-inline`        | Shorthand for `scroll-margin-inline-start`, `scroll-margin-inline-end`                                     |               |
| `scroll-margin-inline-end`    | `<length>`                                                                                                 |               |
| `scroll-margin-inline-start`  | `<length>`                                                                                                 |               |
| `scroll-margin-left`          | `<length>`                                                                                                 |               |
| `scroll-margin-right`         | `<length>`                                                                                                 |               |
| `scroll-margin-top`           | `<length>`                                                                                                 |               |
| `scroll-padding`              | Shorthand for `scroll-padding-top`, `scroll-padding-right`, `scroll-padding-bottom`, `scroll-padding-left` |               |
| `scroll-padding-block`        | Shorthand for `scroll-padding-block-start`, `scroll-padding-block-end`                                     |               |
| `scroll-padding-block-end`    | `<length-percentage>`, `auto`                                                                              |               |
| `scroll-padding-block-start`  | `<length-percentage>`, `auto`                                                                              |               |
| `scroll-padding-bottom`       | `<length-percentage>`, `auto`                                                                              |               |
| `scroll-padding-inline`       | Shorthand for `scroll-padding-inline-start`, `scroll-padding-inline-end`                                   |               |
| `scroll-padding-inline-end`   | `<length-percentage>`, `auto`                                                                              |               |
| `scroll-padding-inline-start` | `<length-percentage>`, `auto`                                                                              |               |
| `scroll-padding-left`         | `<length-percentage>`, `auto`                                                                              |               |
| `scroll-padding-right`        | `<length-percentage>`, `auto`                                                                              |               |
| `scroll-padding-top`          | `<length-percentage>`, `auto`                                                                              |               |
| `scroll-snap-align`           | `center`, `end`, `none`, `start`                                                                           |               |
| `scroll-snap-stop`            | `always`, `normal`                                                                                         |               |
| `scroll-snap-type`            | `block`, `both`, `inline`, `mandatory`, `none`, `proximity`, `x`, `y`                                      | `pair`        |

These properties are not supported:

`scroll-initial-target`

## CSS Scrollbars Styling

| Property          | Values                 | Not supported |
| ----------------- | ---------------------- | ------------- |
| `scrollbar-width` | `auto`, `none`, `thin` |               |

## CSS Shapes

| Property                | Values                                                           | Not supported |
| ----------------------- | ---------------------------------------------------------------- | ------------- |
| `shape-image-threshold` | `<number>`, `<percentage>`                                       |               |
| `shape-margin`          | `<length-percentage>`                                            |               |
| `shape-outside`         | `<basic-shape>`, `<image>`, `<visual-box>`, `margin-box`, `none` |               |

## CSS Speech

These properties are not supported:

`speak`

## CSS Table

| Property          | Values                 | Not supported |
| ----------------- | ---------------------- | ------------- |
| `border-collapse` | `collapse`, `separate` |               |
| `border-spacing`  | `<length>`             |               |
| `caption-side`    | `bottom`, `top`        |               |
| `empty-cells`     | `hide`, `show`         |               |
| `table-layout`    | `auto`, `fixed`        |               |

## CSS Text

| Property                | Values                                                                             | Not supported |
| ----------------------- | ---------------------------------------------------------------------------------- | ------------- |
| `hyphenate-character`   | `<string>`, `auto`                                                                 |               |
| `hyphenate-limit-chars` | `<integer>`, `auto`                                                                |               |
| `hyphens`               | `auto`, `manual`, `none`                                                           |               |
| `letter-spacing`        | `<length-percentage>`, `normal`                                                    |               |
| `line-break`            | `anywhere`, `auto`, `loose`, `normal`, `strict`                                    |               |
| `overflow-wrap`         | `anywhere`, `break-word`, `normal`                                                 |               |
| `tab-size`              | `<length>`, `<number>`                                                             |               |
| `text-align`            | Shorthand for `text-align-last`                                                    |               |
| `text-align-last`       | `auto`, `center`, `end`, `justify`, `left`, `right`, `start`                       |               |
| `text-autospace`        | `no-autospace`, `normal`                                                           |               |
| `text-fit`              | `<percentage>`, `consistent`, `grow`, `none`, `per-line`, `per-line-all`, `shrink` |               |
| `text-indent`           | `<length-percentage>`, `each-line`, `hanging`                                      |               |
| `text-justify`          | `auto`, `inter-character`, `inter-word`, `none`                                    |               |
| `text-spacing-trim`     | `space-all`, `space-first`, `trim-start`                                           |               |
| `text-wrap`             | Shorthand for `text-wrap-mode`, `text-wrap-style`                                  |               |
| `text-wrap-mode`        | `nowrap`, `wrap`                                                                   |               |
| `text-wrap-style`       | `auto`, `balance`, `pretty`, `stable`                                              |               |
| `white-space`           | Shorthand for `white-space-collapse`, `text-wrap-mode`                             |               |
| `white-space-collapse`  | `break-spaces`, `collapse`, `preserve`, `preserve-breaks`                          |               |
| `word-break`            | `auto-phrase`, `break-all`, `break-word`, `keep-all`, `normal`                     |               |
| `word-spacing`          | `<length-percentage>`, `normal`                                                    |               |
| `word-wrap`             | `normal`                                                                           |               |

## CSS Text Decoration

| Property                    | Values                                                                                                              | Not supported |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------- |
| `text-decoration`           | Shorthand for `text-decoration-line`, `text-decoration-thickness`, `text-decoration-style`, `text-decoration-color` |               |
| `text-decoration-color`     | `<color>`                                                                                                           |               |
| `text-decoration-inset`     | `<length-percentage>`, `auto`                                                                                       |               |
| `text-decoration-line`      | `blink`, `grammar-error`, `line-through`, `none`, `overline`, `spelling-error`, `underline`                         |               |
| `text-decoration-skip-ink`  | `all`, `auto`, `none`                                                                                               |               |
| `text-decoration-style`     | `dashed`, `dotted`, `double`, `solid`, `wavy`                                                                       |               |
| `text-decoration-thickness` | `<length-percentage>`, `<line-width>`, `auto`, `from-font`                                                          |               |
| `text-emphasis`             | Shorthand for `text-emphasis-style`, `text-emphasis-color`                                                          |               |
| `text-emphasis-color`       | `<color>`                                                                                                           |               |
| `text-emphasis-position`    | `left`, `over`, `right`, `under`                                                                                    |               |
| `text-emphasis-style`       | `<string>`, `circle`, `dot`, `double-circle`, `filled`, `none`, `open`, `sesame`, `triangle`                        |               |
| `text-shadow`               | `<color>`, `<length>`, `none`                                                                                       |               |
| `text-underline-offset`     | `<length-percentage>`, `auto`                                                                                       |               |
| `text-underline-position`   | `auto`, `from-font`, `left`, `right`, `under`                                                                       |               |

## CSS Transforms

| Property              | Values                                                                        | Not supported |
| --------------------- | ----------------------------------------------------------------------------- | ------------- |
| `backface-visibility` | `hidden`, `visible`                                                           |               |
| `perspective`         | `<length>`, `none`                                                            |               |
| `perspective-origin`  | `<position>`                                                                  |               |
| `rotate`              | `<angle>`, `<number>`, `none`, `x`, `y`, `z`                                  |               |
| `scale`               | `<number>`, `<percentage>`, `none`                                            |               |
| `transform`           | `<transform-list>`, `none`                                                    |               |
| `transform-box`       | `border-box`, `content-box`, `fill-box`, `stroke-box`, `view-box`             |               |
| `transform-origin`    | `<length-percentage>`, `<length>`, `bottom`, `center`, `left`, `right`, `top` |               |
| `transform-style`     | `flat`, `preserve-3d`                                                         |               |
| `translate`           | `<length-percentage>`, `<length>`, `none`                                     |               |

## CSS Transitions

| Property                     | Values                                                                                                                              | Not supported |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `transition`                 | Shorthand for `transition-property`, `transition-duration`, `transition-timing-function`, `transition-delay`, `transition-behavior` |               |
| `transition-behavior`        | `allow-discrete`, `normal`                                                                                                          |               |
| `transition-delay`           | `<time>`                                                                                                                            |               |
| `transition-duration`        | `<time>`                                                                                                                            |               |
| `transition-property`        | `<custom-ident>`, `all`, `none`                                                                                                     |               |
| `transition-timing-function` | `<easing-function>`                                                                                                                 |               |

## CSS Values and Units

These properties are not supported:

`interpolate-size`

## CSS View Transitions

| Property                | Values                                           | Not supported |
| ----------------------- | ------------------------------------------------ | ------------- |
| `view-transition-class` | `<custom-ident>`, `none`                         |               |
| `view-transition-group` | `<custom-ident>`, `contain`, `nearest`, `normal` |               |
| `view-transition-name`  | `<custom-ident>`, `none`                         |               |
| `view-transition-scope` | `all`, `none`                                    |               |

## CSS Viewport

| Property | Values                     | Not supported |
| -------- | -------------------------- | ------------- |
| `zoom`   | `<number>`, `<percentage>` |               |

## CSS Will Change

| Property      | Values                                                  | Not supported |
| ------------- | ------------------------------------------------------- | ------------- |
| `will-change` | `<custom-ident>`, `auto`, `contents`, `scroll-position` |               |

## CSS Writing Modes

| Property               | Values                                                                         | Not supported |
| ---------------------- | ------------------------------------------------------------------------------ | ------------- |
| `direction`            | `ltr`, `rtl`                                                                   |               |
| `text-combine-upright` | `all`, `none`                                                                  |               |
| `text-orientation`     | `mixed`, `sideways`, `upright`                                                 |               |
| `unicode-bidi`         | `bidi-override`, `embed`, `isolate`, `isolate-override`, `normal`, `plaintext` |               |
| `writing-mode`         | `horizontal-tb`, `sideways-lr`, `sideways-rl`, `vertical-lr`, `vertical-rl`    |               |

## Filter Effects

| Property                      | Values                        | Not supported |
| ----------------------------- | ----------------------------- | ------------- |
| `backdrop-filter`             | `<filter-value-list>`, `none` |               |
| `color-interpolation-filters` | `auto`, `linearRGB`, `sRGB`   |               |
| `filter`                      | `<filter-value-list>`, `none` |               |
| `flood-color`                 | `<color>`                     |               |
| `flood-opacity`               | `<'opacity'>`                 |               |
| `lighting-color`              | `<color>`                     |               |

## MathML

| Property         | Values                                         | Not supported |
| ---------------- | ---------------------------------------------- | ------------- |
| `math-depth`     | `<integer>`, `add()`, `auto-add`               |               |
| `math-shift`     | `compact`, `normal`                            |               |
| `math-style`     | `compact`, `normal`                            |               |
| `text-transform` | `capitalize`, `lowercase`, `none`, `uppercase` | `math-auto`   |

## Motion Path

| Property          | Values                                                                                                                                     | Not supported |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `offset`          | Shorthand for `offset-path`, `offset-distance`, `offset-rotate`, `offset-anchor`, `offset-position`                                        |               |
| `offset-anchor`   | `<position>`, `auto`                                                                                                                       |               |
| `offset-distance` | `<length-percentage>`                                                                                                                      |               |
| `offset-path`     | `<angle>`, `<basic-shape>`, `<coord-box>`, `<position>`, `<radial-extent>`, `<string>`, `at`, `contain`, `none`, `ray()`, `sides`, `url()` |               |
| `offset-position` | `<position>`, `auto`, `normal`                                                                                                             |               |
| `offset-rotate`   | `<angle>`, `auto`, `reverse`                                                                                                               |               |

## Other

| Property                            | Values                   | Not supported |
| ----------------------------------- | ------------------------ | ------------- |
| `-webkit-border-horizontal-spacing` | `0px`                    |               |
| `-webkit-border-image`              | `none`                   |               |
| `-webkit-border-vertical-spacing`   | `0px`                    |               |
| `-webkit-box-decoration-break`      | `slice`                  |               |
| `-webkit-box-direction`             | `normal`                 |               |
| `-webkit-font-smoothing`            | Accepted, with no effect |               |
| `-webkit-line-break`                | `auto`                   |               |
| `-webkit-ruby-position`             | `before`                 |               |
| `-webkit-text-combine`              | `none`                   |               |
| `-webkit-text-orientation`          | `vertical-right`         |               |
| `-webkit-text-security`             | `none`                   |               |
| `-webkit-user-drag`                 | `auto`                   |               |
| `-webkit-writing-mode`              | `horizontal-tb`          |               |
| `buffered-rendering`                | `auto`                   |               |
| `color-rendering`                   | `auto`                   |               |

## Pointer Events

| Property       | Values                                                                                                        | Not supported |
| -------------- | ------------------------------------------------------------------------------------------------------------- | ------------- |
| `touch-action` | `auto`, `manipulation`, `none`, `pan-down`, `pan-left`, `pan-right`, `pan-up`, `pan-x`, `pan-y`, `pinch-zoom` |               |

## Scalable Vector Graphics

| Property              | Values                                                                              | Not supported |
| --------------------- | ----------------------------------------------------------------------------------- | ------------- |
| `color-interpolation` | `auto`, `linearRGB`, `sRGB`                                                         |               |
| `cx`                  | `<length-percentage>`                                                               |               |
| `cy`                  | `<length-percentage>`                                                               |               |
| `d`                   | `none`                                                                              |               |
| `dominant-baseline`   | `alphabetic`, `auto`, `central`, `hanging`, `ideographic`, `mathematical`, `middle` |               |
| `fill`                | `<paint>`                                                                           |               |
| `fill-opacity`        | `<'opacity'>`                                                                       |               |
| `fill-rule`           | `evenodd`, `nonzero`                                                                |               |
| `marker`              | Shorthand for `marker-start`, `marker-mid`, `marker-end`                            |               |
| `marker-end`          | `none`                                                                              |               |
| `marker-mid`          | `none`                                                                              |               |
| `marker-start`        | `none`                                                                              |               |
| `paint-order`         | `fill`, `markers`, `normal`, `stroke`                                               |               |
| `r`                   | `<length-percentage>`                                                               |               |
| `rx`                  | `<length-percentage>`, `auto`                                                       |               |
| `ry`                  | `<length-percentage>`, `auto`                                                       |               |
| `shape-rendering`     | `auto`, `crispEdges`, `geometricPrecision`, `optimizeSpeed`                         |               |
| `stop-color`          | `<'color'>`                                                                         |               |
| `stop-opacity`        | `<'opacity'>`                                                                       |               |
| `stroke`              | `<paint>`                                                                           |               |
| `stroke-dasharray`    | `<length-percentage>`, `<number>`, `none`                                           |               |
| `stroke-dashoffset`   | `<length-percentage>`, `<number>`                                                   |               |
| `stroke-linecap`      | `butt`, `round`, `square`                                                           |               |
| `stroke-linejoin`     | `bevel`, `miter`, `round`                                                           |               |
| `stroke-miterlimit`   | `<number>`                                                                          |               |
| `stroke-opacity`      | `<'opacity'>`                                                                       |               |
| `stroke-width`        | `<length-percentage>`, `<line-width>`, `<number>`                                   |               |
| `text-anchor`         | `end`, `middle`, `start`                                                            |               |
| `text-rendering`      | Accepted, with no effect                                                            |               |
| `vector-effect`       | `non-scaling-stroke`, `none`                                                        |               |
| `visibility`          | `collapse`, `hidden`, `visible`                                                     |               |
| `x`                   | `<length-percentage>`                                                               |               |
| `y`                   | `<length-percentage>`                                                               |               |

## Scroll-driven Animations

| Property                | Values                                                       | Not supported |
| ----------------------- | ------------------------------------------------------------ | ------------- |
| `animation-range`       | Shorthand for `animation-range-start`, `animation-range-end` |               |
| `animation-range-end`   | `<length-percentage>`, `normal`                              |               |
| `animation-range-start` | `<length-percentage>`, `normal`                              |               |
| `scroll-timeline`       | Shorthand for `scroll-timeline-name`, `scroll-timeline-axis` |               |
| `scroll-timeline-axis`  | `block`, `inline`, `x`, `y`                                  |               |
| `scroll-timeline-name`  | `<dashed-ident>`, `none`                                     |               |
| `timeline-scope`        | `<dashed-ident>`, `none`                                     |               |
| `view-timeline`         | Shorthand for `view-timeline-name`, `view-timeline-axis`     |               |
| `view-timeline-axis`    | `block`, `inline`, `x`, `y`                                  |               |
| `view-timeline-inset`   | `<length-percentage>`, `auto`                                |               |
| `view-timeline-name`    | `<dashed-ident>`, `none`                                     |               |

## WebKit Extensions

| Property                             | Values                                                                                                                                                                                                                        | Not supported |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `-webkit-align-content`              | `center`                                                                                                                                                                                                                      |               |
| `-webkit-align-items`                | `center`                                                                                                                                                                                                                      |               |
| `-webkit-align-self`                 | `normal`                                                                                                                                                                                                                      |               |
| `-webkit-animation`                  | Shorthand for `animation-name`, `animation-duration`, `animation-timing-function`, `animation-delay`, `animation-iteration-count`, `animation-direction`, `animation-fill-mode`, `animation-play-state`, `animation-timeline` |               |
| `-webkit-animation-delay`            | `1s`                                                                                                                                                                                                                          |               |
| `-webkit-animation-direction`        | `normal`                                                                                                                                                                                                                      |               |
| `-webkit-animation-duration`         | `1s`                                                                                                                                                                                                                          |               |
| `-webkit-animation-fill-mode`        | `none`                                                                                                                                                                                                                        |               |
| `-webkit-animation-iteration-count`  | `infinite`                                                                                                                                                                                                                    |               |
| `-webkit-animation-name`             | `none`                                                                                                                                                                                                                        |               |
| `-webkit-animation-play-state`       | `running`                                                                                                                                                                                                                     |               |
| `-webkit-animation-timing-function`  | `linear`                                                                                                                                                                                                                      |               |
| `-webkit-appearance`                 | `none`                                                                                                                                                                                                                        |               |
| `-webkit-backface-visibility`        | `visible`                                                                                                                                                                                                                     |               |
| `-webkit-background-clip`            | `content-box`                                                                                                                                                                                                                 |               |
| `-webkit-background-origin`          | `content-box`                                                                                                                                                                                                                 |               |
| `-webkit-background-size`            | `1px`                                                                                                                                                                                                                         |               |
| `-webkit-border-bottom-left-radius`  | `1px`                                                                                                                                                                                                                         |               |
| `-webkit-border-bottom-right-radius` | `1px`                                                                                                                                                                                                                         |               |
| `-webkit-border-radius`              | Shorthand for `border-top-left-radius`, `border-top-right-radius`, `border-bottom-right-radius`, `border-bottom-left-radius`                                                                                                  |               |
| `-webkit-border-top-left-radius`     | `1px`                                                                                                                                                                                                                         |               |
| `-webkit-border-top-right-radius`    | `1px`                                                                                                                                                                                                                         |               |
| `-webkit-box-align`                  | `stretch`                                                                                                                                                                                                                     |               |
| `-webkit-box-flex`                   | `0`                                                                                                                                                                                                                           |               |
| `-webkit-box-ordinal-group`          | `1`                                                                                                                                                                                                                           |               |
| `-webkit-box-orient`                 | `horizontal`                                                                                                                                                                                                                  |               |
| `-webkit-box-pack`                   | `start`                                                                                                                                                                                                                       |               |
| `-webkit-box-shadow`                 | `1px 1px`                                                                                                                                                                                                                     |               |
| `-webkit-box-sizing`                 | `content-box`                                                                                                                                                                                                                 |               |
| `-webkit-filter`                     | `none`                                                                                                                                                                                                                        |               |
| `-webkit-flex`                       | Shorthand for `flex-grow`, `flex-shrink`, `flex-basis`                                                                                                                                                                        |               |
| `-webkit-flex-basis`                 | `content`                                                                                                                                                                                                                     |               |
| `-webkit-flex-direction`             | `row`                                                                                                                                                                                                                         |               |
| `-webkit-flex-flow`                  | Shorthand for `flex-direction`, `flex-wrap`                                                                                                                                                                                   |               |
| `-webkit-flex-grow`                  | `1`                                                                                                                                                                                                                           |               |
| `-webkit-flex-shrink`                | `1`                                                                                                                                                                                                                           |               |
| `-webkit-flex-wrap`                  | `wrap`                                                                                                                                                                                                                        |               |
| `-webkit-justify-content`            | `center`                                                                                                                                                                                                                      |               |
| `-webkit-mask`                       | Shorthand for `mask-image`, `mask-position`, `mask-size`, `mask-repeat`, `mask-origin`, `mask-clip`, `mask-composite`, `mask-mode`                                                                                            |               |
| `-webkit-mask-clip`                  | `content-box`                                                                                                                                                                                                                 |               |
| `-webkit-mask-composite`             | `initial`                                                                                                                                                                                                                     |               |
| `-webkit-mask-image`                 | `none`                                                                                                                                                                                                                        |               |
| `-webkit-mask-origin`                | `content-box`                                                                                                                                                                                                                 |               |
| `-webkit-mask-position`              | `left`                                                                                                                                                                                                                        |               |
| `-webkit-mask-position-x`            | `0%`                                                                                                                                                                                                                          |               |
| `-webkit-mask-position-y`            | `0%`                                                                                                                                                                                                                          |               |
| `-webkit-mask-repeat`                | `repeat`                                                                                                                                                                                                                      |               |
| `-webkit-mask-size`                  | `1px`                                                                                                                                                                                                                         |               |
| `-webkit-order`                      | `1`                                                                                                                                                                                                                           |               |
| `-webkit-perspective`                | `none`                                                                                                                                                                                                                        |               |
| `-webkit-perspective-origin`         | `left`                                                                                                                                                                                                                        |               |
| `-webkit-tap-highlight-color`        | `rgba(51, 181, 229, 0.4)`                                                                                                                                                                                                     |               |
| `-webkit-text-fill-color`            | `<color>`                                                                                                                                                                                                                     |               |
| `-webkit-text-size-adjust`           | Accepted, with no effect                                                                                                                                                                                                      |               |
| `-webkit-text-stroke`                | Shorthand for `-webkit-text-stroke-width`, `-webkit-text-stroke-color`                                                                                                                                                        |               |
| `-webkit-text-stroke-color`          | `<color>`                                                                                                                                                                                                                     |               |
| `-webkit-text-stroke-width`          | `<line-width>`                                                                                                                                                                                                                |               |
| `-webkit-transform`                  | `none`                                                                                                                                                                                                                        |               |
| `-webkit-transform-origin`           | `left`                                                                                                                                                                                                                        |               |
| `-webkit-transform-style`            | `flat`                                                                                                                                                                                                                        |               |
| `-webkit-transition`                 | Shorthand for `transition-property`, `transition-duration`, `transition-timing-function`, `transition-delay`, `transition-behavior`                                                                                           |               |
| `-webkit-transition-delay`           | `1s`                                                                                                                                                                                                                          |               |
| `-webkit-transition-duration`        | `1s`                                                                                                                                                                                                                          |               |
| `-webkit-transition-property`        | `all`                                                                                                                                                                                                                         |               |
| `-webkit-transition-timing-function` | `linear`                                                                                                                                                                                                                      |               |
| `-webkit-user-modify`                | `read-only`                                                                                                                                                                                                                   |               |
| `-webkit-user-select`                | `all`, `auto`, `none`, `text`                                                                                                                                                                                                 |               |

## Left out on purpose

These are left out on purpose, because iOS and Android have no equivalent:

| Feature                     | Why                                                    | On iOS and Android                                                           |
| --------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `window-drag`, `app-region` | Only installed desktop web apps can drag their window. | The core parses it with no effect, as a Chromium tab does.                   |
| `scrollbar-color`           | iOS scroll indicators take only a light or dark style. | The color maps to the indicator style on iOS and tints the thumb on Android. |

<!-- end generated -->
