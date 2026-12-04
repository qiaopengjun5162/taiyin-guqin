//! 练琴记录的日历口径 —— 周/月窗口、连续打卡、逐日条带、上次练习距今天数。
//!
//! # 为什么在核心里（2026-12-03 从 `apps/web/src/lib/practice-log.ts` 迁入）
//!
//! 这一组函数没有一个会「报错」，它们只会**算错**：
//!
//! - 周从周日算起还是周一起算，差一天；
//! - 「连续 3 天」在跨月、跨年时断在哪，差一天；
//! - 逐日条带缺一天不占位，空格被挤掉，看起来像「天天练」。
//!
//! 这类错在页面上完全成立——数字都在、颜色都对、只是不对。而只要有一天
//! App / 小程序也显示练琴统计，两端各算一遍就必然在某个跨年的周一上分叉。
//! 所以判定搬进核心，前端只做「把今天是什么日子（本地时区）告诉我」这一步。
//!
//! # 边界：时区留在前端，日历算术在核心
//!
//! 核心拿不到浏览器的时区，也**不该**拿：`2026-12-03` 这个键必须由调用方按
//! **本地**时区算出来（`new Date()` 的 UTC 版本在东八区晚上八点后会退一天，
//! 那是真实踩过的坑）。所以接口收的是 `YYYY-MM-DD` 字符串，不是时间戳。
//! 一旦收成时间戳，就又得在核心实现一遍时区规则，而那永远做不全。
//!
//! # 没迁的两件
//!
//! - `localDateKey(Date)`：它就是「把本地年月日读出来」，是浏览器事实，不是口径。
//! - `formatDuration(seconds)`：纯展示文案（「12 分 30 秒」），属于 UI 层；
//!   哪天练琴统计要做英文，它得跟着 i18n 走，塞进核心只会把中文字符串焊死。

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

/// 一条记录里**与统计有关的那三个字段**。
///
/// 前端的 `PracticeEntry` 还有 `id` / `note` / `recordingId` / `source`，
/// 它们与「这一周练了多久」无关。`serde` 默认忽略未知字段，所以调用方
/// 直接把整条记录塞进来也能解析——只是别指望它们原样回来。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PracticeEntry {
    /// 本地日期 `YYYY-MM-DD`（不是 UTC）。
    pub date: String,
    /// 秒。用 `f64` 而不是整数：旧记录里可能残留小数或负数，
    /// 那一笔该不该算由人判断，核心不替它做取舍（与迁移前的 TS 一致：直接求和）。
    pub seconds: f64,
    #[serde(rename = "scoreTitle", default)]
    pub score_title: String,
}

/// 一段**闭区间**的日期范围。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DateRange {
    pub from: String,
    pub to: String,
}

/// 按曲目聚合的一行。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScoreSeconds {
    pub title: String,
    pub seconds: f64,
}

/// 一个区间内的汇总。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RangeSummary {
    pub seconds: f64,
    /// 有练习的**天数**（同一天记两笔只算一天）。
    pub days: usize,
    #[serde(rename = "entryCount")]
    pub entry_count: usize,
    /// 按曲目聚合，时长降序；并列时保持首次出现的顺序（与 JS `Map` 的插入序一致，
    /// 否则同一份记录在两端会排出不同顺序，而两行时长还完全相同）。
    #[serde(rename = "byScore")]
    pub by_score: Vec<ScoreSeconds>,
}

/// 逐日条带的一格。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DayCell {
    pub date: String,
    pub seconds: f64,
    /// 有记录的条目数（同一天记多笔会 > 1）。
    pub entries: usize,
    #[serde(rename = "isToday")]
    pub is_today: bool,
}

/// 空曲目归到这里。
///
/// 这个字符串是**数据语义**而不是一句文案：它决定「未记曲目的那 20 分钟」
/// 在按曲目聚合时归到哪一行。与迁移前一样留在实现里，不交给调用方传——
/// 传参的话，两个调用方各传一句，同一份记录就会裂成两行。
pub const UNTITLED_SCORE_TITLE: &str = "未记曲目";

// ──────────────────────────────────────────────
// 日期算术（纯整数，不碰时区、不碰夏令时）
// ──────────────────────────────────────────────

/// `YYYY-MM-DD` → `(年, 月, 日)`。格式或日历上非法（2 月 30 日）都返回 `None`。
///
/// 严格校验日期合法性而不是「能解析就用」：`2026-02-30` 会被 JS 的
/// `new Date()` 悄悄滚到 3 月 2 日——那是**另一个日期**，不该和它的输入
/// 得到同一个窗口。
pub fn parse_date_key(key: &str) -> Option<(i32, u32, u32)> {
    let mut parts = key.split('-');
    let year: i32 = parts.next()?.parse().ok()?;
    let month: u32 = parts.next()?.parse().ok()?;
    let day: u32 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    if !(1..=12).contains(&month) || day == 0 || day > days_in_month(year, month) {
        return None;
    }
    Some((year, month, day))
}

/// 这个月有几天。闰年规则按公历（百年不闰、四百年再闰）。
pub fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 0,
    }
}

/// 公历闰年。
pub fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

/// 格式化成 `YYYY-MM-DD`（月/日补零，与前端键格式一致）。
pub fn format_date_key(year: i32, month: u32, day: u32) -> String {
    format!("{year:04}-{month:02}-{day:02}")
}

/// 公历 → 距 1970-01-01 的天数（Howard Hinnant 的 `days_from_civil`）。
///
/// 用这个而不是 `chrono`：核心编进 WASM，多一个依赖就多一份首载体积，
/// 而这里只需要「加減天数」这一件事。算法本身是常数时间的整数运算，
/// 不依赖任何时区数据库——夏令时那类问题在这里**根本不存在**，因为
/// 进来的是日期，不是时刻。
fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = if month <= 2 {
        i64::from(year) - 1
    } else {
        i64::from(year)
    };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400; // [0, 399]
    let mp = (i64::from(month) + 9) % 12; // 3 月为 0
    let doy = (153 * mp + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// 距 1970-01-01 的天数 → 公历。
fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };
    (year as i32, month as u32, day as u32)
}

/// 天数 → `YYYY-MM-DD`。
fn key_from_days(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format_date_key(y, m, d)
}

/// 该日期所在周的**周一**（一周以周一起算：琴课与练习周报都是中文习惯）。
///
/// 1970-01-01 是周四，所以 `days + 3` 对 7 取模正好把周一压到 0。
pub fn monday_of(key: &str) -> Option<String> {
    let (y, m, d) = parse_date_key(key)?;
    let offset = (days_from_civil(y, m, d) + 3).rem_euclid(7);
    Some(key_from_days(days_from_civil(y, m, d) - offset))
}

// ──────────────────────────────────────────────
// 四个口径
// ──────────────────────────────────────────────

/// 本周（周一到周日）的日期范围。
pub fn week_range(key: &str) -> Option<DateRange> {
    let (y, m, d) = parse_date_key(key)?;
    let days = days_from_civil(y, m, d);
    let offset = (days + 3).rem_euclid(7);
    let start = days - offset;
    Some(DateRange {
        from: key_from_days(start),
        to: key_from_days(start + 6),
    })
}

/// 本月的日期范围（1 号到月末）。
pub fn month_range(key: &str) -> Option<DateRange> {
    let (y, m, _) = parse_date_key(key)?;
    Some(DateRange {
        from: format_date_key(y, m, 1),
        to: format_date_key(y, m, days_in_month(y, m)),
    })
}

/// 汇总 `[from, to]` 闭区间内的条目。
///
/// 日期键是定长 `YYYY-MM-DD`，所以**字符串比较即日期比较**，不必解析——
/// 解析一次就要处理「非法日期算哪天」，而这一步在没有解析时根本不存在。
pub fn summarize(entries: &[PracticeEntry], from: &str, to: &str) -> RangeSummary {
    let mut order: Vec<(String, f64)> = Vec::new();
    let mut days: HashSet<&str> = HashSet::new();
    let mut seconds = 0.0;
    let mut entry_count = 0usize;

    for entry in entries {
        if entry.date.as_str() < from || entry.date.as_str() > to {
            continue;
        }
        seconds += entry.seconds;
        entry_count += 1;
        days.insert(entry.date.as_str());

        let trimmed = entry.score_title.trim();
        let title = if trimmed.is_empty() {
            UNTITLED_SCORE_TITLE
        } else {
            trimmed
        };
        match order.iter_mut().find(|(t, _)| t == title) {
            Some(slot) => slot.1 += entry.seconds,
            None => order.push((title.to_string(), entry.seconds)),
        }
    }

    order.sort_by(|a, b| b.1.total_cmp(&a.1));

    RangeSummary {
        seconds,
        days: days.len(),
        entry_count,
        by_score: order
            .into_iter()
            .map(|(title, seconds)| ScoreSeconds { title, seconds })
            .collect(),
    }
}

/// 连续练习天数。
///
/// 今天还没练时从**昨天**往回数：早上打开页面看到「连续 0 天」会把昨天之前
/// 的坚持一并抹掉，那是个假读数。
pub fn streak_days(entries: &[PracticeEntry], today: &str) -> usize {
    if entries.is_empty() {
        return 0;
    }
    let dates: HashSet<&str> = entries.iter().map(|e| e.date.as_str()).collect();
    let Some((y, m, d)) = parse_date_key(today) else {
        return 0;
    };
    let mut cursor = days_from_civil(y, m, d);
    if !dates.contains(key_from_days(cursor).as_str()) {
        cursor -= 1;
    }
    let mut streak = 0usize;
    while dates.contains(key_from_days(cursor).as_str()) {
        streak += 1;
        cursor -= 1;
    }
    streak
}

/// 最近 `days` 天的逐日汇总，**从最早排到今天**。
///
/// 没有记录的日子也占位（`seconds: 0`）：空格子本身就是信息，缺了它，
/// 补出来的条带看起来像「天天练」——那正是「日课」最不能出的错。
pub fn recent_days(entries: &[PracticeEntry], today: &str, days: u32) -> Option<Vec<DayCell>> {
    let (y, m, d) = parse_date_key(today)?;
    let today_days = days_from_civil(y, m, d);
    let span = days.max(1);

    let mut buckets: Vec<(String, f64, usize)> = Vec::new();
    for entry in entries {
        match buckets.iter_mut().find(|(date, _, _)| *date == entry.date) {
            Some(hit) => {
                hit.1 += entry.seconds;
                hit.2 += 1;
            }
            None => buckets.push((entry.date.clone(), entry.seconds, 1)),
        }
    }

    let mut cells = Vec::with_capacity(span as usize);
    for back in (0..span).rev() {
        let date = key_from_days(today_days - i64::from(back));
        let hit = buckets.iter().find(|(bucket, _, _)| *bucket == date);
        cells.push(DayCell {
            seconds: hit.map_or(0.0, |h| h.1),
            entries: hit.map_or(0, |h| h.2),
            is_today: back == 0,
            date,
        });
    }
    Some(cells)
}

/// 上一次有练习是几天前。
///
/// `Some(0)` = 今天练过，`None` = 一条记录都没有。未来的日期不计（本地时钟
/// 被调快过的记录不能让「上次练习」变成负数天）。
pub fn last_practice_gap_days(entries: &[PracticeEntry], today: &str) -> Option<u32> {
    let (y, m, d) = parse_date_key(today)?;
    let today_days = days_from_civil(y, m, d);
    let mut nearest: Option<i64> = None;
    for entry in entries {
        let Some((ey, em, ed)) = parse_date_key(&entry.date) else {
            continue;
        };
        let days = days_from_civil(ey, em, ed);
        if days <= today_days && nearest.is_none_or(|best| days > best) {
            nearest = Some(days);
        }
    }
    nearest.and_then(|days| u32::try_from(today_days - days).ok())
}

// ──────────────────────────────────────────────
// JSON 桥接
// ──────────────────────────────────────────────

fn parse_request<T: serde::de::DeserializeOwned>(input_json: &str) -> Result<T, String> {
    serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))
}

fn date_request(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        date: String,
    }
    Ok(parse_request::<Request>(input_json)?.date)
}

fn entries_today_request(input_json: &str) -> Result<(Vec<PracticeEntry>, String), String> {
    #[derive(Deserialize)]
    struct Request {
        #[serde(default)]
        entries: Vec<PracticeEntry>,
        today: String,
    }
    let req: Request = parse_request(input_json)?;
    Ok((req.entries, req.today))
}

/// 输出 `{"from":"2026-11-30","to":"2026-12-06"}`
pub fn week_range_json(input_json: &str) -> Result<String, String> {
    let date = date_request(input_json)?;
    let range = week_range(&date).ok_or_else(|| format!("日期格式不对：{date}"))?;
    serde_json::to_string(&range).map_err(|e| e.to_string())
}

/// 输出 `{"from":"2026-12-01","to":"2026-12-31"}`
pub fn month_range_json(input_json: &str) -> Result<String, String> {
    let date = date_request(input_json)?;
    let range = month_range(&date).ok_or_else(|| format!("日期格式不对：{date}"))?;
    serde_json::to_string(&range).map_err(|e| e.to_string())
}

/// 输入 `{"entries":[…],"from":"2026-11-30","to":"2026-12-06"}`
pub fn summarize_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        #[serde(default)]
        entries: Vec<PracticeEntry>,
        from: String,
        to: String,
    }
    let req: Request = parse_request(input_json)?;
    serde_json::to_string(&summarize(&req.entries, &req.from, &req.to)).map_err(|e| e.to_string())
}

/// 输出 `{"days":3}`
pub fn streak_days_json(input_json: &str) -> Result<String, String> {
    let (entries, today) = entries_today_request(input_json)?;
    Ok(serde_json::json!({ "days": streak_days(&entries, &today) }).to_string())
}

/// 输入 `{"entries":[…],"today":"2026-12-03","days":14}`
/// 输出 `{"cells":[{…}]}`
pub fn recent_days_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        #[serde(default)]
        entries: Vec<PracticeEntry>,
        today: String,
        #[serde(default = "default_span_days")]
        days: u32,
    }
    let req: Request = parse_request(input_json)?;
    let cells = recent_days(&req.entries, &req.today, req.days)
        .ok_or_else(|| format!("日期格式不对：{}", req.today))?;
    Ok(serde_json::json!({ "cells": cells }).to_string())
}

fn default_span_days() -> u32 {
    14
}

/// 输出 `{"days":0}` / `{"days":null}`
pub fn last_practice_gap_json(input_json: &str) -> Result<String, String> {
    let (entries, today) = entries_today_request(input_json)?;
    let gap = last_practice_gap_days(&entries, &today);
    Ok(serde_json::json!({ "days": gap }).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(date: &str, seconds: f64, title: &str) -> PracticeEntry {
        PracticeEntry {
            date: date.to_string(),
            seconds,
            score_title: title.to_string(),
        }
    }

    #[test]
    fn week_starts_on_monday_and_can_cross_month() {
        // 2026-12-03 是周四 → 本周 11-30（周一）~ 12-06（周日）
        assert_eq!(
            week_range("2026-12-03"),
            Some(DateRange {
                from: "2026-11-30".into(),
                to: "2026-12-06".into(),
            })
        );
        assert_eq!(monday_of("2026-12-03").as_deref(), Some("2026-11-30"));
    }

    #[test]
    fn week_of_a_monday_is_itself() {
        assert_eq!(
            week_range("2026-11-30"),
            Some(DateRange {
                from: "2026-11-30".into(),
                to: "2026-12-06".into(),
            })
        );
        // 周日属于**这一周**的最后一天，不是下一周的第一天
        assert_eq!(
            week_range("2026-12-06"),
            Some(DateRange {
                from: "2026-11-30".into(),
                to: "2026-12-06".into(),
            })
        );
    }

    #[test]
    fn week_across_new_year() {
        // 2026-01-01 是周四 → 本周 2025-12-29 ~ 2026-01-04
        assert_eq!(
            week_range("2026-01-01"),
            Some(DateRange {
                from: "2025-12-29".into(),
                to: "2026-01-04".into(),
            })
        );
    }

    #[test]
    fn month_range_handles_leap_february() {
        assert_eq!(
            month_range("2028-02-15"),
            Some(DateRange {
                from: "2028-02-01".into(),
                to: "2028-02-29".into(),
            })
        );
        assert_eq!(
            month_range("2027-02-15"),
            Some(DateRange {
                from: "2027-02-01".into(),
                to: "2027-02-28".into(),
            })
        );
        assert_eq!(
            month_range("2026-12-31").map(|r| r.to),
            Some("2026-12-31".to_string())
        );
    }

    #[test]
    fn leap_years_follow_the_gregorian_rule() {
        assert!(is_leap_year(2024));
        assert!(!is_leap_year(1900));
        assert!(is_leap_year(2000));
        assert!(is_leap_year(2028));
        assert!(!is_leap_year(2026));
    }

    #[test]
    fn invalid_dates_are_rejected_not_rolled_over() {
        // JS 的 new Date(2026, 1, 30) 会滚到 3 月 2 日；这里必须直接拒绝
        assert!(parse_date_key("2026-02-30").is_none());
        assert!(parse_date_key("2027-02-29").is_none());
        assert!(parse_date_key("2026-13-01").is_none());
        assert!(parse_date_key("2026-00-10").is_none());
        assert!(parse_date_key("2026-12-00").is_none());
        assert!(parse_date_key("2026-12").is_none());
        assert!(parse_date_key("2026-12-03-01").is_none());
        assert!(parse_date_key("").is_none());
        assert!(week_range("2026-02-30").is_none());
        assert!(month_range("nope").is_none());
    }

    #[test]
    fn summarize_counts_days_not_entries() {
        let entries = vec![
            entry("2026-11-30", 600.0, "良宵引"),
            entry("2026-11-30", 300.0, "良宵引"),
            entry("2026-12-01", 1200.0, "平沙落雁"),
        ];
        let s = summarize(&entries, "2026-11-30", "2026-12-06");
        assert_eq!(s.seconds, 2100.0);
        assert_eq!(s.days, 2);
        assert_eq!(s.entry_count, 3);
        assert_eq!(s.by_score[0].title, "平沙落雁");
        assert_eq!(s.by_score[0].seconds, 1200.0);
        assert_eq!(s.by_score[1].title, "良宵引");
        assert_eq!(s.by_score[1].seconds, 900.0);
    }

    #[test]
    fn summarize_puts_blank_titles_in_one_bucket() {
        let entries = vec![
            entry("2026-12-01", 120.0, ""),
            entry("2026-12-02", 60.0, "   "),
        ];
        let s = summarize(&entries, "2026-12-01", "2026-12-31");
        assert_eq!(s.by_score.len(), 1);
        assert_eq!(s.by_score[0].title, UNTITLED_SCORE_TITLE);
        assert_eq!(s.by_score[0].seconds, 180.0);
    }

    #[test]
    fn summarize_keeps_first_seen_order_for_ties() {
        // 时长并列时不能因为内部哈希顺序换行——两端会排出不同结果
        let entries = vec![
            entry("2026-12-01", 300.0, "乙"),
            entry("2026-12-02", 300.0, "甲"),
        ];
        let s = summarize(&entries, "2026-12-01", "2026-12-31");
        assert_eq!(
            s.by_score
                .iter()
                .map(|x| x.title.as_str())
                .collect::<Vec<_>>(),
            vec!["乙", "甲"]
        );
    }

    #[test]
    fn summarize_range_is_inclusive() {
        let entries = vec![
            entry("2026-11-29", 60.0, "a"),
            entry("2026-11-30", 60.0, "a"),
            entry("2026-12-06", 60.0, "a"),
            entry("2026-12-07", 60.0, "a"),
        ];
        let s = summarize(&entries, "2026-11-30", "2026-12-06");
        assert_eq!(s.entry_count, 2);
    }

    #[test]
    fn streak_continues_from_yesterday_when_today_is_empty() {
        let entries = vec![
            entry("2026-12-02", 60.0, "a"),
            entry("2026-12-01", 60.0, "a"),
            entry("2026-11-30", 60.0, "a"),
        ];
        // 今天没练，但昨天练了 → 连续 3 天，而不是 0
        assert_eq!(streak_days(&entries, "2026-12-03"), 3);
        // 断了再练：只数到断点
        let gap = vec![
            entry("2026-12-02", 60.0, "a"),
            entry("2026-11-29", 60.0, "a"),
        ];
        assert_eq!(streak_days(&gap, "2026-12-03"), 1);
        assert_eq!(streak_days(&[], "2026-12-03"), 0);
    }

    #[test]
    fn streak_crosses_month_and_year_boundaries() {
        let entries = vec![
            entry("2026-01-01", 60.0, "a"),
            entry("2025-12-31", 60.0, "a"),
            entry("2025-12-30", 60.0, "a"),
        ];
        assert_eq!(streak_days(&entries, "2026-01-01"), 3);
    }

    #[test]
    fn recent_days_fills_gaps_and_marks_today() {
        let entries = vec![
            entry("2026-12-03", 120.0, "a"),
            entry("2026-12-03", 60.0, "b"),
            entry("2026-12-01", 30.0, "a"),
        ];
        let cells = recent_days(&entries, "2026-12-03", 4).expect("应可出条带");
        assert_eq!(cells.len(), 4);
        assert_eq!(
            cells.iter().map(|c| c.date.as_str()).collect::<Vec<_>>(),
            vec!["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"]
        );
        // 空格必须占位，不能消失
        assert_eq!(cells[0].seconds, 0.0);
        assert_eq!(cells[0].entries, 0);
        assert_eq!(cells[1].seconds, 30.0);
        assert_eq!(cells[2].seconds, 0.0);
        assert_eq!(cells[3].seconds, 180.0);
        assert_eq!(cells[3].entries, 2);
        assert!(cells[3].is_today);
        assert!(!cells[2].is_today);
        // 跨月：11-30 是本月最后一天的前两天，日期必须连续
        let cross = recent_days(&[], "2026-12-01", 3).expect("应可出条带");
        assert_eq!(cross[0].date, "2026-11-29");
        assert_eq!(cross[2].date, "2026-12-01");
    }

    #[test]
    fn recent_days_span_floor_is_one() {
        let cells = recent_days(&[], "2026-12-03", 0).expect("0 天也要给今天这一格");
        assert_eq!(cells.len(), 1);
        assert!(cells[0].is_today);
    }

    #[test]
    fn last_gap_counts_days_since_last_practice() {
        let entries = vec![
            entry("2026-12-01", 60.0, "a"),
            entry("2026-11-20", 60.0, "a"),
        ];
        assert_eq!(last_practice_gap_days(&entries, "2026-12-03"), Some(2));
        assert_eq!(last_practice_gap_days(&[], "2026-12-03"), None);
        // 今天练过 → 0
        let today = vec![entry("2026-12-03", 60.0, "a")];
        assert_eq!(last_practice_gap_days(&today, "2026-12-03"), Some(0));
        // 未来日期（时钟被调快过）不参与
        let future = vec![entry("2026-12-09", 60.0, "a")];
        assert_eq!(last_practice_gap_days(&future, "2026-12-03"), None);
        // 非法日期的记录直接跳过，不拖垮整次计算
        let dirty = vec![
            PracticeEntry {
                date: "2026-02-30".into(),
                seconds: 60.0,
                score_title: String::new(),
            },
            entry("2026-12-02", 60.0, "a"),
        ];
        assert_eq!(last_practice_gap_days(&dirty, "2026-12-03"), Some(1));
    }

    #[test]
    fn json_bridge_roundtrip() {
        let out = week_range_json(r#"{"date":"2026-12-03"}"#).expect("应可算周");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["from"], "2026-11-30");
        assert_eq!(v["to"], "2026-12-06");

        let out = summarize_json(
            r#"{"entries":[{"date":"2026-12-01","seconds":600,"scoreTitle":"良宵引"}],"from":"2026-12-01","to":"2026-12-31"}"#,
        )
        .expect("应可汇总");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["entryCount"], 1);
        assert_eq!(v["byScore"][0]["title"], "良宵引");

        // 前端整条记录塞进来（含无关字段）也应解析：只挑用得上的三个字段
        let out = summarize_json(
            r#"{"entries":[{"id":"x","date":"2026-12-01","createdAt":"2026-12-01T10:00:00Z","seconds":60,"note":"","scoreTitle":"a","source":"manual"}],"from":"2026-12-01","to":"2026-12-31"}"#,
        )
        .expect("无关字段应被忽略");
        assert!(out.contains("\"entryCount\":1"));

        let out = last_practice_gap_json(r#"{"entries":[],"today":"2026-12-03"}"#).expect("空记录");
        assert_eq!(out, r#"{"days":null}"#);
    }

    #[test]
    fn json_bridge_rejects_bad_payload() {
        assert!(week_range_json("not json").is_err());
        assert!(week_range_json(r#"{"date":"2026-02-30"}"#).is_err());
        assert!(recent_days_json(r#"{"today":"nope"}"#).is_err());
        assert!(streak_days_json("[]").is_err());
    }
}
