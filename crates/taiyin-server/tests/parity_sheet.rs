//! 对拍：`taiyin-core::sheet`（新，唯一真相）vs `taiyin_server::sheet_segment`
//! + `template_match`（旧，服务端仍在用）。
//!
//! # 为什么保留这个测试
//!
//! 2026-11-30 把整页识别算法从「服务端 + 浏览器端各一份」收进 core 时，
//! 这个对拍抓到了移植中的两个真实错误：
//!
//!   1. `normalize_gray` 漏了「先 median3 去斑再找外接框」——带噪点的图
//!      会算出更大的外接框，归一化整体偏移，肉眼看不出来。
//!   2. 缩放输入错用原灰度，而正确实现是先二值化（墨=1/白=0）再缩放。
//!
//! 两次都是「看起来对、跑起来差不多」的错，只有逐像素对拍才抓得到。
//!
//! 服务端在 `sheet_segment.rs` 被删掉之前都要留这个测试：它是两份实现
//! 真的等价、而不是「作者认为等价」的唯一证据。

use taiyin_core::sheet as new;
use taiyin_server::sheet_segment as old;

/// 构造一张合成整页：`rows × cols` 个 22×22 墨块。
fn synthetic_page(rows: usize, cols: usize) -> (usize, usize, Vec<u8>) {
    let (w, h) = (60 + cols * 35, 20 + rows * 35);
    let mut luma = vec![255u8; w * h];
    for row in 0..rows {
        for col in 0..cols {
            let y0 = 10 + row * 35;
            let x0 = 10 + col * 35;
            for y in y0..y0 + 22 {
                for x in x0..x0 + 22 {
                    luma[y * w + x] = 0;
                }
            }
        }
    }
    (w, h, luma)
}

#[test]
fn segment_matches_for_several_page_shapes() {
    for (rows, cols) in [(1, 1), (1, 4), (3, 4), (5, 2)] {
        let (w, h, luma) = synthetic_page(rows, cols);
        let a = new::segment_sheet(w, h, &luma);
        let b = old::segment(w, h, &luma);

        assert_eq!(a.len(), b.len(), "{rows}x{cols} 页：行数不同");
        for (r, (ra, rb)) in a.iter().zip(b.iter()).enumerate() {
            assert_eq!(ra.len(), rb.len(), "{rows}x{cols} 页第 {r} 行列数不同");
            for (c, (ca, cb)) in ra.iter().zip(rb.iter()).enumerate() {
                assert_eq!(
                    (ca.y0, ca.y1, ca.x0, ca.x1),
                    (cb.y0, cb.y1, cb.x0, cb.x1),
                    "{rows}x{cols} 页第 {r} 行第 {c} 格不同"
                );
            }
        }
    }
}

#[test]
fn normalize_matches_pixel_for_pixel() {
    // 多种尺寸与内容，覆盖「有墨 / 全白 / 带噪点」
    let cases: Vec<(usize, usize, Vec<u8>)> = vec![
        (
            22,
            22,
            (0..22 * 22)
                .map(|i| if i % 3 == 0 { 0 } else { 200 })
                .collect(),
        ),
        (22, 22, vec![255u8; 22 * 22]),
        (
            16,
            24,
            (0..16 * 24)
                .map(|i| if i % 5 == 0 { 30 } else { 230 })
                .collect(),
        ),
        (
            40,
            18,
            (0..40 * 18)
                .map(|i| if i % 7 < 3 { 10 } else { 245 })
                .collect(),
        ),
    ];
    for (i, (w, h, luma)) in cases.iter().enumerate() {
        let a = new::normalize_gray(*w, *h, luma, 64);
        let b = taiyin_server::template_match::normalize_gray(*w, *h, luma, 64);
        assert_eq!(a.len(), b.len(), "第 {i} 例长度不同");
        assert_eq!(a, b, "第 {i} 例归一化不一致（{w}x{h}）");
    }
}

#[test]
fn match_agrees_with_server_index() {
    // 用服务端真实索引，对同一个 query 分别匹配，结果必须相同
    let idx = &*taiyin_server::template_match::INDEX;
    let core_idx = taiyin_core::sheet::TemplateIndex {
        size: idx.size,
        entries: idx
            .entries
            .iter()
            .map(|e| taiyin_core::sheet::TemplateEntry {
                name: e.name.clone(),
                truths: e.truths.clone(),
                pixels: e.pixels.clone(),
            })
            .collect(),
    };
    assert_eq!(core_idx.entries.len(), idx.entries.len(), "条目数不同");

    // 拿第一条模板自己当 query：必然匹配到它自己（距离 0）
    let first = &idx.entries[0];
    let a = new::match_pixels(&core_idx, &first.pixels).expect("core 应匹配到");
    let b =
        taiyin_server::template_match::match_pixels(idx, &first.pixels).expect("server 应匹配到");
    assert_eq!(a.name, b.name, "最佳匹配不同");
    assert_eq!(a.text, b.text, "文本不同");
    assert!((a.distance - b.distance).abs() < 1e-3, "距离不同");
    assert!((a.margin - b.margin).abs() < 1e-3, "margin 不同");
}
