//! 电子谱面识别 —— 模板匹配 + 整页切分。
//!
//! # 为什么在核心里（2026-11-30 从两处迁入）
//!
//! 迁移前同一套算法有**三份实现**：
//!   - `crates/taiyin-server/src/template_match.rs`（672 行，服务端）
//!   - `crates/taiyin-server/src/sheet_segment.rs`（342 行，服务端）
//!   - `apps/web/src/lib/jianzi-template.ts` + `jianzi-sheet-segment.ts`
//!     （327 + 171 行，浏览器端；头注释自己写着「与 Rust 逐行等价」）
//!
//! 「逐行等价」是最危险的注释：它承诺两份代码永远一样，但没有任何机制保证。
//! 归一化里改一个像素采样点、切分阈值用 `Math.round` 而不是 half-up，
//! 两端就会给出不同的识别结果——**而两边的测试都会绿**，因为各自测各自。
//!
//! # 索引不编进 WASM
//!
//! 模板索引是 1.4MB JSON。服务端用 `include_str!` 编进二进制没问题（那是服务端），
//! 但浏览器端 WASM 只有 450K，塞进去会涨到 1.9MB——首屏代价太大。
//!
//! 所以这里**算法在核心里，索引由调用方传入**：
//!   - 服务端：`INDEX` 静态量（见 `taiyin-server`），进程启动解析一次
//!   - 浏览器：运行时 fetch `data/template_index.json`，按需加载
//!
//! 算法只有一份，索引各取所需——这才是「逐行等价」该有的实现方式。

use serde::{Deserialize, Serialize};

/// 归一化后的模板边长。
pub const SIZE: usize = 64;

// ──────────────────────────────────────────────
// 模板索引
// ──────────────────────────────────────────────

/// 一个模板字形。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TemplateEntry {
    pub name: String,
    /// 等价文本写法（第一个是规范文本，其余是异体，如「半涓/半蠲」）。
    #[serde(default)]
    pub truths: Vec<String>,
    /// 归一化 64x64 灰度像素（0..255）。
    #[serde(skip)]
    pub pixels: Vec<u8>,
}

/// 全量模板索引。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TemplateIndex {
    pub size: usize,
    pub entries: Vec<TemplateEntry>,
}

/// 一处模板匹配结果。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TemplateMatch {
    pub name: String,
    pub text: String,
    /// 与最佳模板的欧氏距离
    pub distance: f32,
    /// 与次佳模板的距离差（越大越可信）
    pub margin: f32,
    /// 诚实置信度：`1 - d1/(d1+margin)`，top-2 难分时接近 0。
    ///
    /// 序列化成字段而不是方法：前端的 `TemplateMatch` 有 `confidence`
    /// 这个属性，少给一个字段会让它变成 `undefined`——
    /// 那种错误不会抛异常，只会让界面上「可信度」一栏空着。
    pub confidence: f32,
}

/// wire 格式的一条：像素以 base64 存放。
#[derive(Debug, Deserialize)]
struct RawEntry {
    name: String,
    #[serde(default)]
    truths: Vec<String>,
    pixels: String,
}

#[derive(Debug, Deserialize)]
struct RawIndex {
    size: usize,
    entries: Vec<RawEntry>,
}

/// 校验索引不变量：边长合法、至少一条、每条像素长度与边长一致。
///
/// 不变量本该由生成脚本保证，这里是第二道闸门。`euclid` 用 `zip` 比较，
/// 长度不一致会**静默按短的算**——那种错法最糟：索引加载得好好的，
/// 识别结果全错，还不报任何错。宁可在加载时就炸。
fn validate_raw_index(raw: &RawIndex) -> Result<(), String> {
    if raw.size == 0 {
        return Err("template_index: size must be > 0".to_string());
    }
    if raw.entries.is_empty() {
        return Err("template_index: entries must not be empty".to_string());
    }
    let want = raw.size * raw.size;
    for e in &raw.entries {
        let n = base64_decode(&e.pixels).map_or(usize::MAX, |p| p.len());
        if n != want {
            return Err(format!(
                "template_index: entry {:?} has {} pixels, expected {} ({}x{})",
                e.name, n, want, raw.size, raw.size
            ));
        }
    }
    Ok(())
}

/// 极简 base64 解码（标准字母表、允许 padding）。
///
/// 不引第三方 crate：解码逻辑 20 行，而 core 是 WASM 目标，
/// 每多一个依赖就多一份体积与审计面。
fn base64_decode(s: &str) -> Option<Vec<u8>> {
    #[inline]
    fn val(c: u8) -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => u32::from(c - b'A'),
            b'a'..=b'z' => u32::from(c - b'a') + 26,
            b'0'..=b'9' => u32::from(c - b'0') + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        })
    }
    let bytes: Vec<u8> = s.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for chunk in bytes.chunks(4) {
        let mut buf = [0u32; 4];
        let mut pad = 0;
        for (i, &c) in chunk.iter().enumerate() {
            if c == b'=' {
                pad += 1;
                buf[i] = 0;
            } else {
                buf[i] = val(c)?;
            }
        }
        if chunk.len() < 2 {
            return None;
        }
        let n = (buf[0] << 18) | (buf[1] << 12) | (buf[2] << 6) | buf[3];
        out.push((n >> 16) as u8);
        if pad < 2 && chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if pad < 1 && chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Some(out)
}

/// 从 wire JSON 解析索引（像素 base64 → `Vec<u8>`）。
pub fn parse_index(json: &str) -> Result<TemplateIndex, String> {
    let raw: RawIndex = serde_json::from_str(json).map_err(|e| format!("索引解析失败：{e}"))?;
    validate_raw_index(&raw)?;
    let entries = raw
        .entries
        .into_iter()
        .map(|e| {
            let pixels = base64_decode(&e.pixels)
                .ok_or_else(|| format!("模板 {:?} 的像素不是合法 base64", e.name))?;
            Ok(TemplateEntry {
                name: e.name,
                truths: e.truths,
                pixels,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(TemplateIndex {
        size: raw.size,
        entries,
    })
}

// ──────────────────────────────────────────────
// 图像算法
// ──────────────────────────────────────────────

/// 3×3 中值滤波（边缘钳位），去椒盐噪点。
pub fn median3(width: usize, height: usize, src: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; width * height];
    let mut win = [0u8; 9];
    for y in 0..height {
        for x in 0..width {
            let mut k = 0;
            for dy in -1i32..=1 {
                for dx in -1i32..=1 {
                    let yy = (y as i32 + dy).clamp(0, height as i32 - 1) as usize;
                    let xx = (x as i32 + dx).clamp(0, width as i32 - 1) as usize;
                    win[k] = src[yy * width + xx];
                    k += 1;
                }
            }
            win.sort_unstable();
            out[y * width + x] = win[4];
        }
    }
    out
}

/// 把任意尺寸的灰度图归一化到 `size × size`。
///
/// 流程：中值去斑 → 阈值 128 取墨迹 → 裁外接框 → 补正方形 → 双线性缩放。
/// 返回 0..255 灰度，与模板生成脚本（`export-rust`）同源。
///
/// ⚠️ 三个容易移植错的细节（2026-11-30 对拍抓到两个）：
///
/// 1. **先 `median3` 去斑**，再找外接框。漏了这步，带噪点的图会算出
///    更大的外接框，归一化结果整体偏移——而肉眼看不出来。
/// 2. 缩放的输入是**二值 canvas**（墨 = 1.0 / 白 = 0.0），不是原灰度值。
///    直接缩放灰度再做阈值，边缘的过渡带宽度会不一样。
/// 3. **全白图返回全 0（黑）**，不是全 255。这是反直觉的一处：
///    空图在「墨量」语义下就是「没有任何墨」，用 0 表示才不会在
///    欧氏距离里被判成「和每个模板都很像」。
pub fn normalize_gray(width: usize, height: usize, luma: &[u8], size: usize) -> Vec<u8> {
    assert_eq!(luma.len(), width * height, "luma 缓冲区尺寸不匹配");
    let smooth = median3(width, height, luma);

    let mut min_x = width;
    let mut min_y = height;
    let mut max_x = 0usize;
    let mut max_y = 0usize;
    for y in 0..height {
        for x in 0..width {
            if smooth[y * width + x] < 128 {
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
            }
        }
    }
    if min_x > max_x {
        return vec![0u8; size * size];
    }

    let cw = max_x - min_x + 1;
    let ch = max_y - min_y + 1;
    let side = cw.max(ch);
    let mut canvas = vec![0f32; side * side];
    let oy = (side - ch) / 2;
    let ox = (side - cw) / 2;
    for y in 0..ch {
        for x in 0..cw {
            if smooth[(min_y + y) * width + min_x + x] < 128 {
                canvas[(oy + y) * side + (ox + x)] = 1.0;
            }
        }
    }
    bilinear_resize(&canvas, side, side, size)
        .into_iter()
        .map(|v| (v * 255.0).round().clamp(0.0, 255.0) as u8)
        .collect()
}

/// 双线性缩放（半像素中心，边缘钳位）。
fn bilinear_resize(canvas: &[f32], w: usize, h: usize, size: usize) -> Vec<f32> {
    let mut out = vec![0f32; size * size];
    let sy = h as f32 / size as f32;
    let sx = w as f32 / size as f32;
    for oy in 0..size {
        let fy = ((oy as f32 + 0.5) * sy - 0.5).clamp(0.0, h as f32 - 1.0);
        let y0 = fy.floor() as usize;
        let y1 = (y0 + 1).min(h - 1);
        let wy = fy - y0 as f32;
        for ox in 0..size {
            let fx = ((ox as f32 + 0.5) * sx - 0.5).clamp(0.0, w as f32 - 1.0);
            let x0 = fx.floor() as usize;
            let x1 = (x0 + 1).min(w - 1);
            let wx = fx - x0 as f32;
            let top = canvas[y0 * w + x0] * (1.0 - wx) + canvas[y0 * w + x1] * wx;
            let bot = canvas[y1 * w + x0] * (1.0 - wx) + canvas[y1 * w + x1] * wx;
            out[oy * size + ox] = top * (1.0 - wy) + bot * wy;
        }
    }
    out
}

/// 欧氏距离（逐像素）。
fn euclid(a: &[u8], b: &[u8]) -> f32 {
    a.iter()
        .zip(b.iter())
        .map(|(x, y)| {
            let d = f32::from(*x) - f32::from(*y);
            d * d
        })
        .sum::<f32>()
        .sqrt()
}

/// 最近邻匹配：返回最佳模板与「最佳/次佳距离差」。
pub fn match_pixels(index: &TemplateIndex, query: &[u8]) -> Option<TemplateMatch> {
    let want = index.size * index.size;
    if query.len() != want {
        return None;
    }
    let mut dists: Vec<(usize, f32)> = index
        .entries
        .iter()
        .enumerate()
        .filter(|(_, e)| e.pixels.len() == want)
        .map(|(i, e)| (i, euclid(&e.pixels, query)))
        .collect();
    dists.sort_by(|a, b| a.1.partial_cmp(&b.1).expect("distances are comparable"));
    let (bi, bd) = *dists.first()?;
    let second = dists.get(1).map_or(bd, |(_, d)| *d);
    let entry = &index.entries[bi];
    let margin = second - bd;
    let d2 = bd + margin;
    let confidence = if d2 <= f32::EPSILON {
        1.0
    } else {
        (1.0 - bd / d2).clamp(0.0, 1.0)
    };
    Some(TemplateMatch {
        name: entry.name.clone(),
        text: entry
            .truths
            .first()
            .cloned()
            .unwrap_or_else(|| entry.name.clone()),
        distance: bd,
        margin,
        confidence,
    })
}

// ──────────────────────────────────────────────
// 整页切分
// ──────────────────────────────────────────────

/// 连续墨段最短长度（像素）：短于此当噪声丢弃。
pub const MIN_RUN: usize = 3;
/// 墨迹阈值（白底黑字）。
pub const THRESH: u8 = 128;
/// 列向间隙容忍比例（白缝 < 0.10×S 不切开）。
pub const COL_GAP_FRAC: f64 = 0.10;
/// 行向间隙容忍比例。
pub const ROW_GAP_FRAC: f64 = 0.10;

/// 字格外接框（end-exclusive）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CellBox {
    pub y0: usize,
    pub y1: usize,
    pub x0: usize,
    pub x1: usize,
}

/// 一个字格的识别结果（几何 + 模板匹配）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SheetCellRecognized {
    /// 行号：从上到下，首行 = 0。
    pub row: usize,
    /// 列号：从左到右，最左 = 0（减字谱阅读顺序为同排从右到左，前端换算）。
    pub col: usize,
    pub rect: CellBox,
    #[serde(rename = "m")]
    pub m: Option<TemplateMatch>,
}

/// 布尔序列的连续 True 段 `[(start, endExclusive), ...]`，间隙不足 `gap_tol` 时合并。
fn runs(flags: &[bool], min_run: usize, gap_tol: usize) -> Vec<(usize, usize)> {
    let mut raw: Vec<(usize, usize)> = Vec::new();
    let mut start: Option<usize> = None;
    for (i, &f) in flags.iter().enumerate() {
        if f && start.is_none() {
            start = Some(i);
        } else if !f && start.is_some() {
            raw.push((start.take().expect("just checked"), i));
        }
    }
    if let Some(s) = start {
        raw.push((s, flags.len()));
    }

    let mut merged: Vec<(usize, usize)> = Vec::new();
    for (s, e) in raw {
        if let Some(last) = merged.last_mut()
            && s - last.1 < gap_tol
        {
            last.1 = e;
            continue;
        }
        merged.push((s, e));
    }
    merged
        .into_iter()
        .filter(|(s, e)| e - s >= min_run)
        .collect()
}

/// 整页灰度 → 按行分组的字格外接框。行从上到下、格从左到右。
pub fn segment_sheet(width: usize, height: usize, luma: &[u8]) -> Vec<Vec<CellBox>> {
    assert_eq!(luma.len(), width * height, "luma buffer size mismatch");
    let smooth = median3(width, height, luma);
    let ink: Vec<bool> = smooth.iter().map(|&v| v < THRESH).collect();

    let mut row_flags = vec![false; height];
    for y in 0..height {
        row_flags[y] = (0..width).any(|x| ink[y * width + x]);
    }
    let col_flags_in = |y0: usize, y1: usize| -> Vec<bool> {
        let mut out = vec![false; width];
        for x in 0..width {
            out[x] = (y0..y1).any(|y| ink[y * width + x]);
        }
        out
    };

    // 页面墨迹尺度 S = 原始墨段里「最大带高 ∪ 最大带宽」
    let mut s_est = 0usize;
    for (y0, y1) in runs(&row_flags, 1, 0) {
        s_est = s_est.max(y1 - y0);
        for (x0, x1) in runs(&col_flags_in(y0, y1), 1, 0) {
            s_est = s_est.max(x1 - x0);
        }
    }
    // half-up 取整，与 Python `int(x + 0.5)` 一致；
    // 勿用「四舍六入五成双」，临界间隙会分叉。
    let k_row = ((ROW_GAP_FRAC * s_est as f64) + 0.5).floor() as usize;
    let k_col = ((COL_GAP_FRAC * s_est as f64) + 0.5).floor() as usize;
    let k_row = k_row.max(3);
    let k_col = k_col.max(3);

    let mut rows = Vec::new();
    for (y0, y1) in runs(&row_flags, MIN_RUN, k_row) {
        let boxes: Vec<CellBox> = runs(&col_flags_in(y0, y1), MIN_RUN, k_col)
            .into_iter()
            .map(|(x0, x1)| CellBox { y0, y1, x0, x1 })
            .collect();
        rows.push(boxes);
    }
    rows
}

/// 切分 + 逐格最近邻匹配。
pub fn recognize_sheet_cells(
    index: &TemplateIndex,
    width: usize,
    height: usize,
    luma: &[u8],
) -> Vec<SheetCellRecognized> {
    let rows = segment_sheet(width, height, luma);
    let mut out = Vec::new();
    for (row, boxes) in rows.iter().enumerate() {
        for (col, b) in boxes.iter().enumerate() {
            let cw = b.x1 - b.x0;
            let ch = b.y1 - b.y0;
            let mut crop = vec![0u8; cw * ch];
            for y in 0..ch {
                for x in 0..cw {
                    crop[y * cw + x] = luma[(b.y0 + y) * width + (b.x0 + x)];
                }
            }
            let size = if index.size == 0 { SIZE } else { index.size };
            let query = normalize_gray(cw, ch, &crop, size);
            out.push(SheetCellRecognized {
                row,
                col,
                rect: *b,
                m: match_pixels(index, &query),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blank(w: usize, h: usize) -> Vec<u8> {
        vec![255u8; w * h]
    }

    #[test]
    fn base64_decode_matches_known_values() {
        assert_eq!(base64_decode("").unwrap(), Vec::<u8>::new());
        assert_eq!(base64_decode("Zg==").unwrap(), b"f");
        assert_eq!(base64_decode("Zm8=").unwrap(), b"fo");
        assert_eq!(base64_decode("Zm9v").unwrap(), b"foo");
        assert_eq!(base64_decode("Zm9vYmFy").unwrap(), b"foobar");
        // 非字母表字符返回 None，而不是静默跳过
        assert!(base64_decode("Zm9v!!").is_none());
    }

    #[test]
    fn median3_removes_single_pixel_noise() {
        let mut img = blank(5, 5);
        img[2 * 5 + 2] = 0; // 中心一个黑点
        let out = median3(5, 5, &img);
        assert_eq!(out[2 * 5 + 2], 255, "孤立的黑点应被中值滤掉");
    }

    #[test]
    fn median3_keeps_solid_block() {
        let mut img = blank(5, 5);
        for y in 1..4 {
            for x in 1..4 {
                img[y * 5 + x] = 0;
            }
        }
        let out = median3(5, 5, &img);
        assert_eq!(out[2 * 5 + 2], 0, "实心块的中心应保持为墨");
    }

    #[test]
    fn normalize_blank_image_is_all_zero() {
        // 反直觉但正确：空图「没有墨」= 全 0（黑）。
        // 若返回全 255，欧氏距离会把它判成「和每个模板都很像」。
        let out = normalize_gray(4, 4, &blank(4, 4), SIZE);
        assert_eq!(out.len(), SIZE * SIZE);
        assert!(out.iter().all(|&v| v == 0), "空白图归一化后应全 0");
    }

    #[test]
    fn normalize_output_has_ink_for_ink_input() {
        let mut img = blank(8, 8);
        for y in 2..6 {
            for x in 2..6 {
                img[y * 8 + x] = 0;
            }
        }
        let out = normalize_gray(8, 8, &img, 16);
        assert_eq!(out.len(), 16 * 16);
        assert!(out.iter().any(|&v| v < 128), "有墨的输入应产出墨像素");
    }

    #[test]
    fn runs_merges_small_gaps() {
        // [T T F T T]，间隙 1 < 容忍 2 → 合并成一段
        let flags = [true, true, false, true, true];
        assert_eq!(runs(&flags, 1, 2), vec![(0, 5)]);
        // 容忍 0 → 不合并
        assert_eq!(runs(&flags, 1, 0), vec![(0, 2), (3, 5)]);
    }

    #[test]
    fn runs_drops_short_segments() {
        let flags = [true, false, false, false, true, true, true];
        // min_run = 2：第一个段长 1 被丢
        assert_eq!(runs(&flags, 2, 1), vec![(4, 7)]);
    }

    #[test]
    fn segment_blank_page_has_no_cells() {
        assert!(segment_sheet(20, 20, &blank(20, 20)).is_empty());
    }

    #[test]
    fn segment_two_rows_of_one_cell() {
        // 两行、每行一个 6×6 墨块，行间留够空白
        let (w, h) = (20usize, 30usize);
        let mut img = blank(w, h);
        for y in 2..8 {
            for x in 2..8 {
                img[y * w + x] = 0;
            }
        }
        for y in 20..26 {
            for x in 2..8 {
                img[y * w + x] = 0;
            }
        }
        let rows = segment_sheet(w, h, &img);
        assert_eq!(rows.len(), 2, "应切出两行");
        assert_eq!(rows[0].len(), 1);
        assert_eq!(rows[1].len(), 1);
    }

    fn tiny_index() -> TemplateIndex {
        // 两个模板：全白 / 全黑，尺寸 4
        TemplateIndex {
            size: 4,
            entries: vec![
                TemplateEntry {
                    name: "white".to_string(),
                    truths: vec!["白".to_string()],
                    pixels: vec![255u8; 16],
                },
                TemplateEntry {
                    name: "black".to_string(),
                    truths: vec!["黑".to_string()],
                    pixels: vec![0u8; 16],
                },
            ],
        }
    }

    #[test]
    fn match_pixels_picks_nearest() {
        let idx = tiny_index();
        let white = vec![255u8; 16];
        let m = match_pixels(&idx, &white).expect("应匹配到");
        assert_eq!(m.name, "white");
        assert_eq!(m.text, "白");

        let black = vec![0u8; 16];
        assert_eq!(match_pixels(&idx, &black).unwrap().name, "black");
    }

    #[test]
    fn match_pixels_rejects_wrong_length() {
        let idx = tiny_index();
        assert!(match_pixels(&idx, &[0u8; 9]).is_none());
    }

    #[test]
    fn match_pixels_uses_first_truth_as_text() {
        let idx = TemplateIndex {
            size: 2,
            entries: vec![TemplateEntry {
                name: "raw".to_string(),
                truths: vec!["正".to_string(), "异".to_string()],
                pixels: vec![0u8; 4],
            }],
        };
        let m = match_pixels(&idx, &[0u8; 4]).unwrap();
        assert_eq!(m.text, "正", "应取第一个 truth 作为规范文本");
    }

    #[test]
    fn parse_index_rejects_bad_invariants() {
        // size = 0
        assert!(parse_index(r#"{"size":0,"entries":[]}"#).is_err());
        // 空 entries
        assert!(parse_index(r#"{"size":4,"entries":[]}"#).is_err());
        // 像素长度不符（4x4 = 16，这里给 1 字节）
        assert!(parse_index(r#"{"size":4,"entries":[{"name":"a","pixels":"AA=="}]}"#).is_err());
        // 像素不是 base64
        assert!(parse_index(r#"{"size":1,"entries":[{"name":"a","pixels":"!!!!"}]}"#).is_err());
    }

    #[test]
    fn parse_index_accepts_valid_payload() {
        // 2x2 = 4 字节全 0 → base64 "AAAAAA=="
        let idx = parse_index(r#"{"size":2,"entries":[{"name":"a","pixels":"AAAAAA=="}]}"#)
            .expect("合法索引应解析成功");
        assert_eq!(idx.size, 2);
        assert_eq!(idx.entries.len(), 1);
        assert_eq!(idx.entries[0].pixels, vec![0u8; 4]);
    }
}
