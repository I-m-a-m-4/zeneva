//! Reading inventory, customer, and checkout data from another Windows program.
//!
//! Supports three local, zero-cost layers on Windows desktop:
//!   1. **Visual App Picker + Instant Read** (`list_desktop_windows`, `read_desktop_grid`,
//!      `read_desktop_snapshot`): enumerates real top-level applications (filtering out
//!      cloaked OS shells, tool windows, `*-siw` single-instance helpers, and Zeneva's
//!      own process) with real app names and 32x32 PNG icons extracted from each process.
//!      Reads structured grids via Windows UI Automation first, then UIA text/value controls,
//!      and falls back to Windows 10/11 built-in `Windows.Media.Ocr` (offline, in-memory,
//!      zero screenshots saved to disk).
//!   2. **Supervised Auto-Scroll Capture** (`supervised_scroll_page`, `get_cursor_position`):
//!      sends ONLY a read-only `PageDown` key to the user-selected window while continuously
//!      watching for `Esc` or mouse movement so the user can abort instantly. Never clicks
//!      buttons or types characters.
//!   3. **48-Hour Passive Shadow Mode** (`poll_watched_process`): checks the active foreground
//!      window (<1ms when another app is focused) and only captures when the merchant's
//!      explicitly allowlisted legacy app is active and its title passes the sensitive-window
//!      privacy filter.
//!
//! Everything Windows-specific is gated behind `#[cfg(target_os = "windows")]` so macOS,
//! Linux, Android, and iOS targets compile cleanly with explicit stubs.

use serde::{Deserialize, Serialize};

/// Compute a fast FNV-1a content hash so unchanged screens and duplicate pages are skipped.
pub fn fnv1a_hash(text: &str) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for byte in text.as_bytes() {
        hash ^= *byte as u32;
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{:08x}:{}", hash, text.len())
}

/// Hard privacy blocklist: even when the user explicitly allowlists an app (e.g., a browser
/// running a web POS), never capture windows whose title suggests credentials, banking,
/// private browsing, or authentication screens.
pub fn is_sensitive_window_title(title: &str) -> bool {
    let lower = title.to_ascii_lowercase();
    const BLOCKED: &[&str] = &[
        "password",
        "passcode",
        "1password",
        "bitwarden",
        "lastpass",
        "keepass",
        "dashlane",
        "incognito",
        "inprivate",
        "private browsing",
        "sign in",
        "log in",
        "login",
        "two-factor",
        "2fa",
        "authenticator",
        "one-time password",
        "verification code",
        "internet banking",
        "online banking",
        "mobile banking",
        "gtbank",
        "access bank",
        "zenith bank",
        "firstbank",
        "uba ",
        "kuda",
        "opay",
        "palmpay",
        "moniepoint",
        "metamask",
        "phantom wallet",
        "seed phrase",
        "recovery phrase",
        "private key",
    ];
    BLOCKED.iter().any(|needle| lower.contains(needle))
}

/// Known OS shells, helper hosts, and single-instance message windows that should never
/// clutter the merchant's app picker.
pub fn is_noise_window(title: &str, process_name: &str) -> bool {
    let t = title.trim();
    if t.is_empty() {
        return true;
    }
    let tl = t.to_ascii_lowercase();
    let pl = process_name.trim().to_ascii_lowercase();

    // Tauri / Electron single-instance hidden message windows (`com.zeneva.app-siw`, etc.)
    if tl.ends_with("-siw") || tl.starts_with("com.zeneva.") {
        return true;
    }
    if matches!(
        tl.as_str(),
        "program manager"
            | "windows input experience"
            | "microsoft text input application"
            | "msctfime ui"
            | "default ime"
            | "task switching"
            | "windows shell experience host"
            | "settings"
    ) {
        return true;
    }
    if matches!(
        pl.as_str(),
        "zeneva.exe"
            | "app.exe"
            | "textinputhost.exe"
            | "searchhost.exe"
            | "shellexperiencehost.exe"
            | "startmenuexperiencehost.exe"
            | "lockapp.exe"
            | "applicationframehost.exe"
            | "snippingtool.exe"
            | "screenclippinghost.exe"
            | "taskmgr.exe"
            | "systemsettings.exe"
            | "explorer.exe"
    ) && !tl.contains("file explorer")
    {
        return true;
    }
    false
}

/// Returns true when UIA text lines contain genuine structured/retail content rather than
/// just a few toolbar/menu/status-bar strings (which previously prevented Windows OCR from running).
pub fn uia_text_looks_substantial(lines: &[String]) -> bool {
    if lines.len() < 6 {
        return false;
    }
    let mut retail_dense = 0usize;
    let mut distinct_non_trivial = 0usize;
    for raw in lines {
        let s = raw.trim();
        if s.len() < 3 {
            continue;
        }
        distinct_non_trivial += 1;
        let has_tab = s.contains('\t');
        let has_kv = s.contains(':') && s.split_once(':').map(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty()).unwrap_or(false);
        let has_digit = s.bytes().any(|b| b.is_ascii_digit());
        if has_tab || (has_kv && has_digit) || (has_digit && s.len() >= 6) {
            retail_dense += 1;
        }
    }
    distinct_non_trivial >= 6 && retail_dense >= 2
}

/// Checks whether a captured BGRA pixel buffer has real visual variance rather than a solid
/// blank/black/white/dark-gray surface (which `PrintWindow` commonly returns for GPU-accelerated
/// Chrome, Edge, Electron, and WPF windows).
///
/// Accepts crisp 2-color monochrome legacy UIs (black text on white) while rejecting blank or
/// single-color frames with only incidental border pixels.
pub fn frame_has_visual_content(bgra: &[u8]) -> bool {
    let pixel_count = bgra.len() / 4;
    if pixel_count < 64 {
        return false;
    }
    let stride = (pixel_count / 4000).max(1);
    let bucket_at = |px_idx: usize| -> u16 {
        let base = px_idx * 4;
        let b = (bgra[base] >> 3) as u16;
        let g = (bgra[base + 1] >> 3) as u16;
        let r = (bgra[base + 2] >> 3) as u16;
        (r << 10) | (g << 5) | b
    };

    let first_bucket = bucket_at(0);
    let mut non_bg_samples = 0usize;
    let mut idx = 0usize;
    while idx < pixel_count {
        if bucket_at(idx) != first_bucket {
            non_bg_samples += 1;
            if non_bg_samples >= 16 {
                return true;
            }
        }
        idx += stride;
    }
    false
}

/// Optional case-insensitive title scope filter (used to lock browser Shadow Watch to
/// a specific web POS tab like "QuickBooks" or "Loyverse" instead of every Chrome tab).
pub fn title_matches_filter(title: &str, filter: Option<&str>) -> bool {
    let Some(raw) = filter else {
        return true;
    };
    let needle = raw.trim().to_ascii_lowercase();
    if needle.is_empty() {
        return true;
    }
    title.to_ascii_lowercase().contains(&needle)
}

/// Fast dual visual change signature computed in <0.5ms on a compact downscaled BGRA buffer:
///  1. Block-averaged 9x8 luminance gradient dHash (64-bit) for layout changes.
///  2. Quantized inner-client FNV-1a checksum (32-bit) that catches single scrolled rows or
///     price edits on white-background POS tables where sparse point hashes miss text changes.
pub fn compute_frame_change_signature(bgra: &[u8], width: i32, height: i32) -> (u64, u32) {
    if width < 16 || height < 16 {
        return (0, 0);
    }
    let w = width as usize;
    let h = height as usize;
    if bgra.len() < w * h * 4 {
        return (0, 0);
    }

    const COLS: usize = 9;
    const ROWS: usize = 8;
    let mut grid = [0u32; COLS * ROWS];
    let cell_w = (w / COLS).max(1);
    let cell_h = (h / ROWS).max(1);

    for r in 0..ROWS {
        let y0 = r * cell_h;
        let y1 = ((r + 1) * cell_h).min(h);
        let sy = ((y1 - y0) / 4).max(1);
        for c in 0..COLS {
            let x0 = c * cell_w;
            let x1 = ((c + 1) * cell_w).min(w);
            let sx = ((x1 - x0) / 4).max(1);
            let mut sum = 0u32;
            let mut cnt = 0u32;
            let mut y = y0;
            while y < y1 {
                let mut x = x0;
                while x < x1 {
                    let off = (y * w + x) * 4;
                    let b = bgra[off] as u32;
                    let g = bgra[off + 1] as u32;
                    let r_ch = bgra[off + 2] as u32;
                    sum += (r_ch * 77 + g * 150 + b * 29) >> 8;
                    cnt += 1;
                    x += sx;
                }
                y += sy;
            }
            grid[r * COLS + c] = if cnt > 0 { sum / cnt } else { 0 };
        }
    }

    let mut dhash: u64 = 0;
    let mut bit = 0u32;
    for r in 0..ROWS {
        for c in 0..(COLS - 1) {
            if grid[r * COLS + c] > grid[r * COLS + c + 1] {
                dhash |= 1u64 << bit;
            }
            bit += 1;
        }
    }

    // Dense quantized inner-client checksum (ignores window borders/titlebar clock flicker)
    let x_start = (w * 4) / 100;
    let x_end = (w * 96) / 100;
    let y_start = (h * 8) / 100;
    let y_end = (h * 94) / 100;
    let mut text_sig: u32 = 0x811c_9dc5;
    let step_x = (w / 160).max(1);
    let step_y = (h / 90).max(1);
    let mut y = y_start;
    while y < y_end {
        let mut x = x_start;
        while x < x_end {
            let off = (y * w + x) * 4;
            let luma = ((bgra[off + 2] as u32 * 77 + bgra[off + 1] as u32 * 150 + bgra[off] as u32 * 29) >> 12) as u8;
            // Bucket aggressively (4-bit luma) to ignore subpixel antialiasing noise while catching text edits
            text_sig ^= luma as u32;
            text_sig = text_sig.wrapping_mul(0x0100_0193);
            x += step_x;
        }
        y += step_y;
    }

    (dhash, text_sig)
}

/// Fast 64-bit perceptual difference hash wrapper (kept for unit tests & direct callers).
#[allow(dead_code)]
pub fn compute_perceptual_frame_hash(bgra: &[u8], width: i32, height: i32) -> u64 {
    compute_frame_change_signature(bgra, width, height).0
}

/// Bitwise Hamming distance between two 64-bit perceptual frame hashes.
pub fn hamming_distance_u64(a: u64, b: u64) -> u32 {
    (a ^ b).count_ones()
}

/// Fast 2x bilinear upscale with mild luminance contrast enhancement for small-font
/// legacy Windows POS grids (8-9pt VB6/Delphi/Tally/QuickBooks tables), materially
/// improving `Windows.Media.Ocr` accuracy on digits (`0` vs `O`, `5` vs `S`, `,` vs `.`).
pub fn upscale_bgra_2x(bgra: &[u8], width: i32, height: i32) -> (Vec<u8>, i32, i32) {
    let w = width.max(1) as usize;
    let h = height.max(1) as usize;
    let out_w = w * 2;
    let out_h = h * 2;
    let mut out = vec![255u8; out_w * out_h * 4];
    if bgra.len() < w * h * 4 {
        return (out, out_w as i32, out_h as i32);
    }

    let contrast = |v: u8| -> u8 {
        // Mild S-curve stretch around midpoint 128 to sharpen dark text on light grids
        let centered = v as i32 - 128;
        ((centered * 118) / 100 + 128).clamp(0, 255) as u8
    };

    for y in 0..out_h {
        let sy = y / 2;
        let sy1 = (sy + 1).min(h - 1);
        let wy = (y & 1) as u32;
        for x in 0..out_w {
            let sx = x / 2;
            let sx1 = (sx + 1).min(w - 1);
            let wx = (x & 1) as u32;

            let i00 = (sy * w + sx) * 4;
            let i10 = (sy * w + sx1) * 4;
            let i01 = (sy1 * w + sx) * 4;
            let i11 = (sy1 * w + sx1) * 4;
            let dst = (y * out_w + x) * 4;

            for ch in 0..3 {
                let top = if wx == 0 {
                    bgra[i00 + ch] as u32
                } else {
                    (bgra[i00 + ch] as u32 + bgra[i10 + ch] as u32) >> 1
                };
                let bot = if wx == 0 {
                    bgra[i01 + ch] as u32
                } else {
                    (bgra[i01 + ch] as u32 + bgra[i11 + ch] as u32) >> 1
                };
                let val = if wy == 0 { top } else { (top + bot) >> 1 } as u8;
                out[dst + ch] = contrast(val);
            }
            out[dst + 3] = 255;
        }
    }

    (out, out_w as i32, out_h as i32)
}

/// Strip a detected left-hand navigation sidebar from positioned OCR words before row clustering.
///
/// Legacy & web POS apps (Tally, QuickBooks, Loyverse, Sage, Odoo) almost always render a narrow
/// left menu (`Dashboard`, `Inventory`, `Sales`, `Settings`) on the same Y coordinates as the main
/// product/customer table. Without isolating it, sidebar labels fuse into Column 0 of product rows.
fn strip_left_nav_sidebar(words: Vec<PositionedWord>) -> Vec<PositionedWord> {
    if words.len() < 12 {
        return words;
    }
    let min_x = words.iter().map(|w| w.x).fold(f32::INFINITY, f32::min);
    let max_x = words
        .iter()
        .map(|w| w.x + w.width)
        .fold(f32::NEG_INFINITY, f32::max);
    let span = max_x - min_x;
    if span < 520.0 {
        return words;
    }

    // Look for a clear vertical whitespace gutter between 11% and 28% of window width
    // where almost no word crosses the split line, left side has mostly short non-numeric nav labels,
    // and right side carries the actual retail data (numbers/prices/tables).
    let left_start = min_x + span * 0.11;
    let left_end = min_x + span * 0.28;
    let step = (span * 0.015).max(10.0);

    let mut best_split: Option<f32> = None;
    let mut best_score = 0.0_f32;
    let mut probe = left_start;
    while probe <= left_end {
        let mut crossing = 0usize;
        let mut left_words = 0usize;
        let mut left_numeric = 0usize;
        let mut left_nav_hits = 0usize;
        let mut right_words = 0usize;
        let mut right_numeric = 0usize;

        for w in &words {
            let right = w.x + w.width;
            if w.x < probe && right > probe {
                crossing += 1;
            } else if right <= probe {
                left_words += 1;
                if w.text.bytes().any(|b| b.is_ascii_digit()) {
                    left_numeric += 1;
                }
                let lower = w.text.trim().to_ascii_lowercase();
                if matches!(
                    lower.as_str(),
                    "dashboard"
                        | "home"
                        | "inventory"
                        | "products"
                        | "items"
                        | "sales"
                        | "pos"
                        | "customers"
                        | "reports"
                        | "settings"
                        | "invoices"
                        | "suppliers"
                        | "ledger"
                        | "ledgers"
                        | "purchases"
                        | "expenses"
                        | "staff"
                        | "logout"
                        | "help"
                        | "billing"
                ) {
                    left_nav_hits += 1;
                }
            } else {
                right_words += 1;
                if w.text.bytes().any(|b| b.is_ascii_digit()) {
                    right_numeric += 1;
                }
            }
        }

        if crossing == 0
            && left_words >= 3
            && left_nav_hits >= 2
            && left_numeric * 4 <= left_words
            && right_words >= 8
            && right_numeric >= 2
        {
            let score = (left_nav_hits as f32) * 3.0 + (right_numeric as f32) - (left_numeric as f32) * 2.0;
            if score > best_score {
                best_score = score;
                best_split = Some(probe);
            }
        }
        probe += step;
    }

    if let Some(split_x) = best_split {
        if words.iter().filter(|w| w.x >= split_x).count() >= 6 {
            return words.into_iter().filter(|w| w.x >= split_x).collect();
        }
    }
    words
}

/// Strip a detected right-hand touchscreen POS numpad / quick-tender panel (`7 8 9`, `Pay`, `Cash`, `Clear`)
/// so keypad buttons on the same Y lines as cart/product rows never bleed into table columns.
fn strip_right_pos_numpad(words: Vec<PositionedWord>) -> Vec<PositionedWord> {
    if words.len() < 10 {
        return words;
    }
    let min_x = words.iter().map(|w| w.x).fold(f32::INFINITY, f32::min);
    let max_x = words
        .iter()
        .map(|w| w.x + w.width)
        .fold(f32::NEG_INFINITY, f32::max);
    let span = max_x - min_x;
    if span < 560.0 {
        return words;
    }

    let is_keypad_token = |raw: &str| -> bool {
        let s = raw.trim().to_ascii_lowercase();
        matches!(
            s.as_str(),
            "0" | "1"
                | "2"
                | "3"
                | "4"
                | "5"
                | "6"
                | "7"
                | "8"
                | "9"
                | "00"
                | "."
                | "c"
                | "ce"
                | "clr"
                | "clear"
                | "del"
                | "back"
                | "enter"
                | "pay"
                | "cash"
                | "card"
                | "tender"
                | "hold"
                | "void"
                | "disc"
                | "qty"
                | "+"
                | "-"
                | "x"
        )
    };

    let right_start = min_x + span * 0.58;
    let right_end = min_x + span * 0.84;
    let step = (span * 0.015).max(10.0);

    let mut best_split: Option<f32> = None;
    let mut best_score = 0.0_f32;
    let mut probe = right_start;
    while probe <= right_end {
        let mut crossing = 0usize;
        let mut left_words = 0usize;
        let mut right_words = 0usize;
        let mut right_keypad = 0usize;
        let mut right_single_digits = 0usize;

        for w in &words {
            let right = w.x + w.width;
            if w.x < probe && right > probe {
                crossing += 1;
            } else if w.x >= probe {
                right_words += 1;
                if is_keypad_token(&w.text) {
                    right_keypad += 1;
                }
                if w.text.trim().len() == 1 && w.text.trim().bytes().all(|b| b.is_ascii_digit()) {
                    right_single_digits += 1;
                }
            } else {
                left_words += 1;
            }
        }

        // Require clear gutter, >=5 keypad tokens (including >=3 single-digit keys) comprising >=75% of right pane
        if crossing == 0
            && left_words >= 6
            && right_words >= 5
            && right_single_digits >= 3
            && right_keypad * 4 >= right_words * 3
        {
            let score = (right_keypad as f32) * 2.0 + (right_single_digits as f32);
            if score > best_score {
                best_score = score;
                best_split = Some(probe);
            }
        }
        probe += step;
    }

    if let Some(split_x) = best_split {
        if words.iter().filter(|w| w.x + w.width <= split_x).count() >= 6 {
            return words
                .into_iter()
                .filter(|w| w.x + w.width <= split_x)
                .collect();
        }
    }
    words
}

/// Word with screen coordinates from OCR (used to cluster words back into table columns).
#[derive(Debug, Clone)]
pub struct PositionedWord {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub text: String,
}

/// Reconstruct visual rows and columns from positioned OCR words.
///
/// Isolates any detected left navigation sidebar and right touchscreen POS numpad first,
/// groups words whose vertical midpoints fall within the same line band, sorts each row
/// left-to-right, and splits into columns whenever the horizontal whitespace gap between
/// two words is notably wider than an inter-word space.
pub fn cluster_ocr_words_to_rows(mut words: Vec<PositionedWord>) -> (Vec<Vec<String>>, Vec<String>) {
    words.retain(|w| !w.text.trim().is_empty() && w.height > 0.0);
    if words.is_empty() {
        return (Vec::new(), Vec::new());
    }
    words = strip_left_nav_sidebar(words);
    words = strip_right_pos_numpad(words);

    // Estimate median word height for vertical line tolerance
    let mut heights: Vec<f32> = words.iter().map(|w| w.height).collect();
    heights.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let median_h = heights[heights.len() / 2].max(8.0);
    let y_tolerance = (median_h * 0.58).max(6.0);

    // Sort top-to-bottom by vertical midpoint, then left-to-right
    words.sort_by(|a, b| {
        let ay = a.y + a.height * 0.5;
        let by = b.y + b.height * 0.5;
        ay.partial_cmp(&by)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal))
    });

    let mut line_groups: Vec<(f32, Vec<PositionedWord>)> = Vec::new();
    for word in words {
        let mid_y = word.y + word.height * 0.5;
        if let Some((ref mut group_y, ref mut group_words)) = line_groups.last_mut() {
            if (mid_y - *group_y).abs() <= y_tolerance {
                let n = group_words.len() as f32;
                *group_y = (*group_y * n + mid_y) / (n + 1.0);
                group_words.push(word);
                continue;
            }
        }
        line_groups.push((mid_y, vec![word]));
    }

    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut raw_lines: Vec<String> = Vec::new();

    for (_, mut line_words) in line_groups {
        line_words.sort_by(|a, b| a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal));

        let mut cells: Vec<String> = Vec::new();
        let mut current_cell = String::new();
        let mut prev_right = 0.0_f32;
        let mut prev_char_w = 8.0_f32;

        for (idx, w) in line_words.iter().enumerate() {
            let char_count = w.text.chars().count().max(1) as f32;
            let char_w = (w.width / char_count).clamp(4.0, 24.0);

            if idx == 0 {
                current_cell.push_str(w.text.trim());
            } else {
                let gap = w.x - prev_right;
                let col_threshold = (prev_char_w.max(char_w) * 2.1).max(18.0);
                if gap >= col_threshold {
                    if !current_cell.trim().is_empty() {
                        cells.push(current_cell.trim().to_string());
                    }
                    current_cell.clear();
                    current_cell.push_str(w.text.trim());
                } else {
                    current_cell.push(' ');
                    current_cell.push_str(w.text.trim());
                }
            }
            prev_right = w.x + w.width;
            prev_char_w = char_w;
        }
        if !current_cell.trim().is_empty() {
            cells.push(current_cell.trim().to_string());
        }

        if !cells.is_empty() {
            raw_lines.push(cells.join("\t"));
            rows.push(cells);
        }
    }

    (rows, raw_lines)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CursorPoint {
    pub x: i32,
    pub y: i32,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotData {
    /// "uia_grid" | "uia_text" | "windows_ocr"
    pub method: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub raw_lines: Vec<String>,
    pub window_title: String,
    pub app_name: String,
    pub process_name: String,
    pub content_hash: String,
    pub truncated: bool,
}

/// Persistent newline-delimited JSON spool helpers (tenant-scoped & mutex-serialized).
///
/// Enforces Architectural Law 2 (strict tenancy isolation): each business writes to its own
/// sanitized `shadow-spool-{tenant}.jsonl`, and a global `SPOOL_LOCK` prevents concurrent
/// daemon appends from racing with IPC drain/truncation. Contains ONLY filtered text — never pixels.
const MAX_SPOOL_LINES: usize = 400;

static SPOOL_LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();

fn spool_lock() -> &'static std::sync::Mutex<()> {
    SPOOL_LOCK.get_or_init(|| std::sync::Mutex::new(()))
}

/// Sanitize `business_id` into a safe filename token (`[A-Za-z0-9_-]`, max 64 chars) so
/// tenant-scoped spool paths can never traverse directories or collide across businesses.
pub fn sanitize_tenant_key(business_id: &str) -> String {
    let cleaned: String = business_id
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned
    }
}

pub fn append_snapshot_to_spool(path: &std::path::Path, snap: &SnapshotData) {
    use std::io::Write;
    let Ok(_guard) = spool_lock().lock() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let Ok(line) = serde_json::to_string(snap) else {
        return;
    };
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(file, "{line}");
    }
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() > 1_600_000 {
            if let Ok(content) = std::fs::read_to_string(path) {
                let lines: Vec<&str> = content.lines().collect();
                if lines.len() > MAX_SPOOL_LINES {
                    let tail = lines[lines.len() - MAX_SPOOL_LINES..].join("\n") + "\n";
                    let _ = std::fs::write(path, tail);
                }
            }
        }
    }
}

pub fn drain_snapshots_from_spool(path: &std::path::Path) -> Vec<SnapshotData> {
    let Ok(_guard) = spool_lock().lock() else {
        return Vec::new();
    };
    let Ok(content) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let _ = std::fs::write(path, "");
    let mut out = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(snap) = serde_json::from_str::<SnapshotData>(trimmed) {
            out.push(snap);
        }
    }
    out
}

pub fn clear_spool_file(path: &std::path::Path) {
    let Ok(_guard) = spool_lock().lock() else {
        return;
    };
    let _ = std::fs::remove_file(path);
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScrollStepResult {
    pub aborted: bool,
    pub abort_reason: Option<String>,
    pub snapshot: Option<SnapshotData>,
    pub cursor_x: i32,
    pub cursor_y: i32,
}

#[cfg(target_os = "windows")]
mod imp {
    use super::{
        cluster_ocr_words_to_rows, compute_frame_change_signature, fnv1a_hash,
        frame_has_visual_content, is_noise_window, is_sensitive_window_title, title_matches_filter,
        uia_text_looks_substantial, upscale_bgra_2x, CursorPoint, PositionedWord, ScrollStepResult,
        SnapshotData,
    };
    use base64::Engine as _;
    use serde::Serialize;
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::path::Path;
    use std::thread;
    use std::time::Duration;
    use windows::core::{BOOL, HSTRING, PCWSTR, PWSTR};
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;
    use windows::Win32::Foundation::{CloseHandle, ERROR_ACCESS_DENIED, HWND, LPARAM, POINT, RECT, TRUE, WPARAM};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC,
        SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        COLORONCOLOR, DIB_RGB_COLORS, SRCCOPY,
    };
    use windows::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
    };
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationTreeWalker,
        IUIAutomationValuePattern, UIA_CONTROLTYPE_ID, UIA_DataGridControlTypeId,
        UIA_DataItemControlTypeId, UIA_DocumentControlTypeId, UIA_EditControlTypeId,
        UIA_HeaderItemControlTypeId, UIA_ListControlTypeId, UIA_ListItemControlTypeId,
        UIA_TableControlTypeId, UIA_TextControlTypeId, UIA_TreeControlTypeId, UIA_ValuePatternId,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT,
        KEYEVENTF_KEYUP, MOUSEEVENTF_WHEEL, MOUSEINPUT, VK_ESCAPE, VK_NEXT,
    };
    use windows::Win32::UI::Shell::ExtractIconExW;
    use windows::Win32::UI::WindowsAndMessaging::{
        DestroyIcon, DrawIconEx, EnumWindows, GetClassLongPtrW, GetCursorPos,
        GetForegroundWindow, GetWindow, GetWindowLongPtrW, GetWindowRect, GetWindowTextLengthW,
        GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
        SendMessageTimeoutW, SetCursorPos, SetForegroundWindow, ShowWindow, DI_NORMAL, GCLP_HICON,
        GCLP_HICONSM, GWL_EXSTYLE, GW_OWNER, HICON, ICON_BIG, ICON_SMALL, ICON_SMALL2,
        SMTO_ABORTIFHUNG, SW_RESTORE, WM_GETICON, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };

    /// A real user-facing top-level window the owner can pick visually.
    #[derive(Serialize, Clone)]
    #[serde(rename_all = "camelCase")]
    pub struct WindowInfo {
        pub handle: isize,
        pub title: String,
        pub app_name: String,
        pub process_name: String,
        pub icon_data_url: Option<String>,
        pub minimized: bool,
    }

    /// Backwards-compatible grid return payload.
    #[derive(Serialize, Clone)]
    #[serde(rename_all = "camelCase")]
    pub struct GridData {
        pub headers: Vec<String>,
        pub rows: Vec<Vec<String>>,
        pub kind: String,
        pub truncated: bool,
    }

    const MAX_ROWS: usize = 20_000;
    const MAX_COLS: usize = 64;
    const MAX_NODES: usize = 60_000;
    const MAX_TEXT_NODES: usize = 6_000;
    const MAX_DEPTH: usize = 40;
    const PW_RENDERFULLCONTENT: u32 = 0x0000_0002;

    fn name_of(element: &IUIAutomationElement) -> String {
        unsafe {
            element
                .CurrentName()
                .map(|bstr| bstr.to_string())
                .unwrap_or_default()
        }
    }

    fn value_of(element: &IUIAutomationElement) -> Option<String> {
        unsafe {
            let pattern: IUIAutomationValuePattern =
                element.GetCurrentPatternAs(UIA_ValuePatternId).ok()?;
            let val = pattern.CurrentValue().ok()?.to_string();
            if val.trim().is_empty() {
                None
            } else {
                Some(val)
            }
        }
    }

    fn control_type(element: &IUIAutomationElement) -> i32 {
        unsafe {
            element
                .CurrentControlType()
                .map(|id: UIA_CONTROLTYPE_ID| id.0)
                .unwrap_or(0)
        }
    }

    fn children_of(
        walker: &IUIAutomationTreeWalker,
        element: &IUIAutomationElement,
        cap: usize,
    ) -> Vec<IUIAutomationElement> {
        let mut out = Vec::new();
        unsafe {
            let Ok(first) = walker.GetFirstChildElement(element) else {
                return out;
            };
            let mut current = first;
            loop {
                out.push(current.clone());
                if out.len() >= cap {
                    break;
                }
                match walker.GetNextSiblingElement(&current) {
                    Ok(next) => current = next,
                    Err(_) => break,
                }
            }
        }
        out
    }

    fn window_title(hwnd: HWND) -> String {
        unsafe {
            let length = GetWindowTextLengthW(hwnd);
            if length <= 0 {
                return String::new();
            }
            let mut buffer = vec![0u16; length as usize + 1];
            let written = GetWindowTextW(hwnd, &mut buffer);
            if written <= 0 {
                return String::new();
            }
            String::from_utf16_lossy(&buffer[..written as usize])
        }
    }

    fn is_window_cloaked(hwnd: HWND) -> bool {
        unsafe {
            let mut cloaked: u32 = 0;
            let res = DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut c_void,
                size_of::<u32>() as u32,
            );
            res.is_ok() && cloaked != 0
        }
    }

    fn is_process_access_denied(pid: u32) -> bool {
        if pid == 0 {
            return false;
        }
        unsafe {
            match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                Ok(handle) => {
                    let _ = CloseHandle(handle);
                    false
                }
                Err(e) => e.code() == ERROR_ACCESS_DENIED.to_hresult(),
            }
        }
    }

    fn process_exe_path(pid: u32) -> Option<String> {
        if pid == 0 {
            return None;
        }
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = vec![0u16; 1024];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            );
            let _ = CloseHandle(handle);
            ok.ok()?;
            Some(String::from_utf16_lossy(&buf[..size as usize]))
        }
    }

    fn read_exe_friendly_name(exe_path: &str) -> Option<String> {
        unsafe {
            let wide_path: Vec<u16> = exe_path.encode_utf16().chain(std::iter::once(0)).collect();
            let mut handle_zero: u32 = 0;
            let size = GetFileVersionInfoSizeW(PCWSTR(wide_path.as_ptr()), Some(&mut handle_zero));
            if size == 0 {
                return None;
            }
            let mut data = vec![0u8; size as usize];
            GetFileVersionInfoW(
                PCWSTR(wide_path.as_ptr()),
                Some(0),
                size,
                data.as_mut_ptr() as *mut c_void,
            )
            .ok()?;

            // Query language/codepage translation table first
            let mut trans_ptr: *mut c_void = std::ptr::null_mut();
            let mut trans_len: u32 = 0;
            let trans_query = HSTRING::from("\\VarFileInfo\\Translation");
            let mut pairs: Vec<(u16, u16)> = Vec::new();
            if VerQueryValueW(
                data.as_ptr() as *const c_void,
                &trans_query,
                &mut trans_ptr,
                &mut trans_len,
            )
            .as_bool()
                && !trans_ptr.is_null()
                && trans_len >= 4
            {
                let pair = std::slice::from_raw_parts(trans_ptr as *const u16, 2);
                pairs.push((pair[0], pair[1]));
            }
            // Common English fallbacks
            pairs.push((0x0409, 0x04b0));
            pairs.push((0x0409, 0x04e4));

            for (lang, cp) in pairs {
                for field in ["FileDescription", "ProductName"] {
                    let sub = format!("\\StringFileInfo\\{:04x}{:04x}\\{}", lang, cp, field);
                    let query = HSTRING::from(sub);
                    let mut val_ptr: *mut c_void = std::ptr::null_mut();
                    let mut val_len: u32 = 0;
                    if VerQueryValueW(
                        data.as_ptr() as *const c_void,
                        &query,
                        &mut val_ptr,
                        &mut val_len,
                    )
                    .as_bool()
                        && !val_ptr.is_null()
                        && val_len > 1
                    {
                        let slice =
                            std::slice::from_raw_parts(val_ptr as *const u16, val_len as usize);
                        let trimmed = String::from_utf16_lossy(slice)
                            .trim_end_matches('\0')
                            .trim()
                            .to_string();
                        if !trimmed.is_empty() && trimmed.len() <= 64 {
                            return Some(trimmed);
                        }
                    }
                }
            }
            None
        }
    }

    fn clean_stem_name(exe_path: Option<&str>, fallback_title: &str) -> (String, String) {
        let process_name = exe_path
            .and_then(|p| Path::new(p).file_name())
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();

        if let Some(path) = exe_path {
            if let Some(desc) = read_exe_friendly_name(path) {
                return (desc, process_name);
            }
            if let Some(stem) = Path::new(path).file_stem().map(|s| s.to_string_lossy().to_string()) {
                if !stem.is_empty() {
                    let mut chars = stem.chars();
                    let pretty = match chars.next() {
                        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                        None => stem,
                    };
                    return (pretty, process_name);
                }
            }
        }
        (fallback_title.to_string(), process_name)
    }

    /// Render a Windows `HICON` to a 32x32 transparent `data:image/png;base64,...` string.
    fn hicon_to_png_data_url(hicon: HICON) -> Option<String> {
        if hicon.is_invalid() {
            return None;
        }
        const SIZE: i32 = 32;
        unsafe {
            let screen_dc = GetDC(None);
            let mem_dc = CreateCompatibleDC(Some(screen_dc));
            if mem_dc.is_invalid() {
                ReleaseDC(None, screen_dc);
                return None;
            }

            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: SIZE,
                    biHeight: -SIZE, // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };

            let mut bits_ptr: *mut c_void = std::ptr::null_mut();
            let hbmp = CreateDIBSection(Some(mem_dc), &bmi, DIB_RGB_COLORS, &mut bits_ptr, None, 0);
            let Ok(hbmp) = hbmp else {
                let _ = DeleteDC(mem_dc);
                ReleaseDC(None, screen_dc);
                return None;
            };
            if bits_ptr.is_null() {
                let _ = DeleteObject(hbmp.into());
                let _ = DeleteDC(mem_dc);
                ReleaseDC(None, screen_dc);
                return None;
            }

            let pixel_len = (SIZE * SIZE * 4) as usize;
            std::ptr::write_bytes(bits_ptr as *mut u8, 0, pixel_len);
            let old = SelectObject(mem_dc, hbmp.into());
            let drawn = DrawIconEx(mem_dc, 0, 0, hicon, SIZE, SIZE, 0, None, DI_NORMAL).is_ok();

            let mut rgba = Vec::with_capacity(pixel_len);
            if drawn {
                let bgra = std::slice::from_raw_parts(bits_ptr as *const u8, pixel_len);
                let any_alpha = bgra.chunks_exact(4).any(|px| px[3] != 0);
                for px in bgra.chunks_exact(4) {
                    let b = px[0];
                    let g = px[1];
                    let r = px[2];
                    let a = if any_alpha {
                        px[3]
                    } else if r != 0 || g != 0 || b != 0 {
                        255
                    } else {
                        0
                    };
                    rgba.extend_from_slice(&[r, g, b, a]);
                }
            }

            SelectObject(mem_dc, old);
            let _ = DeleteObject(hbmp.into());
            let _ = DeleteDC(mem_dc);
            ReleaseDC(None, screen_dc);

            if !drawn || rgba.iter().all(|&b| b == 0) {
                return None;
            }

            let mut png_bytes: Vec<u8> = Vec::with_capacity(2048);
            {
                let mut encoder = png::Encoder::new(&mut png_bytes, SIZE as u32, SIZE as u32);
                encoder.set_color(png::ColorType::Rgba);
                encoder.set_depth(png::BitDepth::Eight);
                let mut writer = encoder.write_header().ok()?;
                writer.write_image_data(&rgba).ok()?;
            }
            let b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
            Some(format!("data:image/png;base64,{b64}"))
        }
    }

    fn extract_window_icon(hwnd: HWND, exe_path: Option<&str>) -> Option<String> {
        unsafe {
            // 1. Ask the window directly (short timeout so hung windows never stall the picker)
            for icon_kind in [ICON_BIG as usize, ICON_SMALL2 as usize, ICON_SMALL as usize] {
                let mut result: usize = 0;
                let ok = SendMessageTimeoutW(
                    hwnd,
                    WM_GETICON,
                    WPARAM(icon_kind),
                    LPARAM(0),
                    SMTO_ABORTIFHUNG,
                    80,
                    Some(&mut result),
                );
                if ok.0 != 0 && result != 0 {
                    if let Some(url) = hicon_to_png_data_url(HICON(result as *mut c_void)) {
                        return Some(url);
                    }
                }
            }

            // 2. Window class icon
            for idx in [GCLP_HICON, GCLP_HICONSM] {
                let raw = GetClassLongPtrW(hwnd, idx);
                if raw != 0 {
                    if let Some(url) = hicon_to_png_data_url(HICON(raw as *mut c_void)) {
                        return Some(url);
                    }
                }
            }

            // 3. Executable embedded icon
            if let Some(path) = exe_path {
                let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
                let mut large = HICON::default();
                let count = ExtractIconExW(
                    PCWSTR(wide.as_ptr()),
                    0,
                    Some(&mut large),
                    None,
                    1,
                );
                if count > 0 && !large.is_invalid() {
                    let url = hicon_to_png_data_url(large);
                    let _ = DestroyIcon(large);
                    if url.is_some() {
                        return url;
                    }
                }
            }
            None
        }
    }

    pub fn list_windows() -> Result<Vec<WindowInfo>, String> {
        let mut found: Vec<WindowInfo> = Vec::new();
        let current_pid = unsafe { GetCurrentProcessId() };

        struct EnumCtx {
            current_pid: u32,
            out: Vec<WindowInfo>,
        }

        let mut ctx = EnumCtx {
            current_pid,
            out: Vec::new(),
        };

        unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
            unsafe {
                let ctx = &mut *(lparam.0 as *mut EnumCtx);

                if !IsWindowVisible(hwnd).as_bool() {
                    return TRUE;
                }
                if is_window_cloaked(hwnd) {
                    return TRUE;
                }

                // Skip Zeneva's own windows (including `com.zeneva.app-siw` single-instance window)
                let mut pid: u32 = 0;
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                if pid == 0 || pid == ctx.current_pid {
                    return TRUE;
                }

                // Skip tool windows and owned popups unless explicitly marked as top-level app windows
                let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
                let is_app_window = (ex_style & WS_EX_APPWINDOW.0) != 0;
                if (ex_style & WS_EX_TOOLWINDOW.0) != 0 && !is_app_window {
                    return TRUE;
                }
                if let Ok(owner) = GetWindow(hwnd, GW_OWNER) {
                    if !owner.is_invalid() && !is_app_window {
                        return TRUE;
                    }
                }

                let minimized = IsIconic(hwnd).as_bool();
                if !minimized {
                    let mut rect = RECT::default();
                    if GetWindowRect(hwnd, &mut rect).is_ok() {
                        let w = rect.right - rect.left;
                        let h = rect.bottom - rect.top;
                        if w < 160 || h < 100 {
                            return TRUE;
                        }
                    }
                }

                let title = window_title(hwnd);
                if title.trim().is_empty() {
                    return TRUE;
                }

                let exe_path = process_exe_path(pid);
                let (app_name, process_name) = clean_stem_name(exe_path.as_deref(), &title);

                if is_noise_window(&title, &process_name) {
                    return TRUE;
                }

                let icon_data_url = extract_window_icon(hwnd, exe_path.as_deref());

                ctx.out.push(WindowInfo {
                    handle: hwnd.0 as isize,
                    title,
                    app_name,
                    process_name,
                    icon_data_url,
                    minimized,
                });
                TRUE
            }
        }

        unsafe {
            EnumWindows(
                Some(callback),
                LPARAM(&mut ctx as *mut EnumCtx as isize),
            )
            .map_err(|e| format!("Could not list open windows: {e}"))?;
        }

        found.extend(ctx.out);
        Ok(found)
    }

    /// RAII COM Multi-Threaded Apartment guard.
    ///
    /// Both UI Automation clients (per Microsoft docs) and WinRT `OcrEngine::RecognizeAsync().get()`
    /// run deadlock-free on MTA, and calling `CoUninitialize` in `Drop` guarantees we never pollute
    /// Tokio's `spawn_blocking` thread pool with leaked apartment state.
    struct ComMtaGuard {
        should_uninit: bool,
    }

    impl ComMtaGuard {
        fn enter() -> Self {
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            Self {
                should_uninit: hr.is_ok(),
            }
        }
    }

    impl Drop for ComMtaGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    pub fn read_window_grid(handle: isize) -> Result<GridData, String> {
        if handle == 0 {
            return Err("No window was selected.".into());
        }
        let _com = ComMtaGuard::enter();
        unsafe {
            let automation: IUIAutomation =
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| format!("Windows accessibility is unavailable: {e}"))?;
            let window = automation
                .ElementFromHandle(HWND(handle as *mut _))
                .map_err(|_| "That window could not be read. It may have been closed.".to_string())?;
            let walker = automation
                .ControlViewWalker()
                .map_err(|e| format!("Could not inspect that window: {e}"))?;

            try_read_uia_grid(&walker, &window)?.ok_or_else(|| {
                "No product list could be found in that window. Try Supervised Auto-Scroll or copy-and-paste instead."
                    .to_string()
            })
        }
    }

    fn try_read_uia_grid(
        walker: &IUIAutomationTreeWalker,
        window: &IUIAutomationElement,
    ) -> Result<Option<GridData>, String> {
        let wanted: [(i32, &str); 4] = [
            (UIA_DataGridControlTypeId.0, "grid"),
            (UIA_TableControlTypeId.0, "table"),
            (UIA_ListControlTypeId.0, "list"),
            (UIA_TreeControlTypeId.0, "tree"),
        ];

        let containers = find_containers(walker, window, &wanted);
        let mut best: Option<GridData> = None;
        for (container, kind) in containers {
            let grid = read_container(walker, &container, kind);
            let better = match &best {
                None => !grid.rows.is_empty(),
                Some(held) => grid.rows.len() > held.rows.len(),
            };
            if better {
                best = Some(grid);
            }
        }
        Ok(best.filter(|g| !g.rows.is_empty()))
    }

    fn read_uia_text_lines(
        walker: &IUIAutomationTreeWalker,
        root: &IUIAutomationElement,
    ) -> Vec<String> {
        let mut lines: Vec<String> = Vec::new();
        let mut frontier = vec![(root.clone(), 0usize)];
        let mut visited = 0usize;

        while let Some((element, depth)) = frontier.pop() {
            visited += 1;
            if visited > MAX_TEXT_NODES {
                break;
            }
            let kind = control_type(&element);
            if kind == UIA_TextControlTypeId.0
                || kind == UIA_EditControlTypeId.0
                || kind == UIA_DocumentControlTypeId.0
                || kind == UIA_DataItemControlTypeId.0
                || kind == UIA_ListItemControlTypeId.0
            {
                let name = name_of(&element);
                let val = value_of(&element);
                let combined = match (name.trim(), val.as_deref().map(str::trim)) {
                    ("", Some(v)) if !v.is_empty() => v.to_string(),
                    (n, Some(v)) if !n.is_empty() && !v.is_empty() && n != v => {
                        format!("{n}\t{v}")
                    }
                    (n, _) if !n.is_empty() => n.to_string(),
                    _ => String::new(),
                };
                if !combined.is_empty() && lines.last().map(|s| s.as_str()) != Some(&combined) {
                    lines.push(combined);
                }
            }
            if depth >= 22 {
                continue;
            }
            // Push children in reverse so pop() visits top-to-bottom in visual reading order
            let mut kids = children_of(walker, &element, 256);
            kids.reverse();
            for child in kids {
                frontier.push((child, depth + 1));
            }
        }
        lines
    }

    /// Run Windows 10/11 built-in offline `Windows.Media.Ocr` on an in-memory BGRA8 buffer.
    /// Automatically applies a fast 2x bilinear upscale + mild contrast stretch on compact
    /// legacy POS windows (<=1280x820) so 8-9pt VB6/Tally/QuickBooks digits read cleanly.
    pub(super) fn ocr_bgra_buffer(
        bgra_buf: &[u8],
        width: i32,
        height: i32,
    ) -> Result<(Vec<Vec<String>>, Vec<String>), String> {
        let _com = ComMtaGuard::enter();
        let upscaled_storage: Option<(Vec<u8>, i32, i32)> =
            if width >= 120 && height >= 80 && width <= 1280 && height <= 820 {
                Some(upscale_bgra_2x(bgra_buf, width, height))
            } else {
                None
            };
        let (ocr_bytes, ocr_w, ocr_h) = match upscaled_storage.as_ref() {
            Some((buf, w, h)) => (buf.as_slice(), *w, *h),
            None => (bgra_buf, width, height),
        };

        let writer = DataWriter::new().map_err(|e| format!("WinRT DataWriter failed: {e}"))?;
        writer
            .WriteBytes(ocr_bytes)
            .map_err(|e| format!("WinRT buffer write failed: {e}"))?;
        let ibuffer = writer
            .DetachBuffer()
            .map_err(|e| format!("WinRT detach buffer failed: {e}"))?;

        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
            &ibuffer,
            BitmapPixelFormat::Bgra8,
            ocr_w,
            ocr_h,
        )
        .map_err(|e| format!("WinRT SoftwareBitmap failed: {e}"))?;

        let engine = OcrEngine::TryCreateFromUserProfileLanguages()
            .or_else(|_| {
                let en = Language::CreateLanguage(&HSTRING::from("en-US"))?;
                OcrEngine::TryCreateFromLanguage(&en)
            })
            .map_err(|e| {
                format!(
                    "Windows OCR engine unavailable (install English Windows language pack): {e}"
                )
            })?;

        let async_op = engine
            .RecognizeAsync(&bitmap)
            .map_err(|e| format!("Windows OCR recognize call failed: {e}"))?;
        let result = async_op
            .get()
            .map_err(|e| format!("Windows OCR failed: {e}"))?;

        let mut words: Vec<PositionedWord> = Vec::new();
        if let Ok(lines) = result.Lines() {
            for line in lines {
                if let Ok(line_words) = line.Words() {
                    for w in line_words {
                        if let (Ok(rect), Ok(text)) = (w.BoundingRect(), w.Text()) {
                            words.push(PositionedWord {
                                x: rect.X,
                                y: rect.Y,
                                width: rect.Width,
                                height: rect.Height,
                                text: text.to_string(),
                            });
                        }
                    }
                }
            }
        }

        Ok(cluster_ocr_words_to_rows(words))
    }

    /// Capture only the selected window's pixels into memory and run Windows 10/11's built-in
    /// offline `Windows.Media.Ocr` engine. Pixel buffers are dropped immediately in RAM.
    fn capture_window_ocr(hwnd: HWND) -> Result<(Vec<Vec<String>>, Vec<String>), String> {
        unsafe {
            if IsIconic(hwnd).as_bool() {
                return Err("Window is minimized and cannot be OCR-captured while minimized.".into());
            }

            // Use GetWindowRect (full window bounds) so PrintWindow(PW_RENDERFULLCONTENT)
            // doesn't clip right/bottom edges on 125%–150% DPI-scaled laptops.
            let mut rect = RECT::default();
            GetWindowRect(hwnd, &mut rect)
                .map_err(|e| format!("Could not read window bounds: {e}"))?;
            let width = (rect.right - rect.left).clamp(0, 3200);
            let height = (rect.bottom - rect.top).clamp(0, 2200);
            if width < 64 || height < 48 {
                return Err("Window is too small to read.".into());
            }

            let screen_dc = GetDC(None);
            let mem_dc = CreateCompatibleDC(Some(screen_dc));
            if mem_dc.is_invalid() {
                ReleaseDC(None, screen_dc);
                return Err("Could not allocate capture device context.".into());
            }

            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height, // top-down BGRA
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };

            let mut bits_ptr: *mut c_void = std::ptr::null_mut();
            let hbmp = CreateDIBSection(Some(mem_dc), &bmi, DIB_RGB_COLORS, &mut bits_ptr, None, 0)
                .map_err(|e| {
                    let _ = DeleteDC(mem_dc);
                    ReleaseDC(None, screen_dc);
                    format!("Could not allocate capture surface: {e}")
                })?;

            let byte_len = (width as usize) * (height as usize) * 4;
            std::ptr::write_bytes(bits_ptr as *mut u8, 0, byte_len);
            let old = SelectObject(mem_dc, hbmp.into());

            let mut printed = PrintWindow(hwnd, mem_dc, PRINT_WINDOW_FLAGS(PW_RENDERFULLCONTENT)).as_bool();
            let mut has_content = if printed {
                let slice = std::slice::from_raw_parts(bits_ptr as *const u8, byte_len);
                frame_has_visual_content(slice)
            } else {
                false
            };

            // Fallback to BitBlt when PrintWindow returns a blank/solid-white/solid-gray frame
            // (common on GPU-accelerated Chrome, Edge, Electron, and WPF windows) and the target is foreground.
            if !has_content && GetForegroundWindow() == hwnd {
                printed = BitBlt(
                    mem_dc,
                    0,
                    0,
                    width,
                    height,
                    Some(screen_dc),
                    rect.left,
                    rect.top,
                    SRCCOPY,
                )
                .is_ok();
                if printed {
                    let slice = std::slice::from_raw_parts(bits_ptr as *const u8, byte_len);
                    has_content = frame_has_visual_content(slice);
                }
            }

            let mut bgra_buf = Vec::new();
            if printed && has_content {
                bgra_buf = std::slice::from_raw_parts(bits_ptr as *const u8, byte_len).to_vec();
                // Ensure opaque alpha for WinRT OCR
                for px in bgra_buf.chunks_exact_mut(4) {
                    px[3] = 255;
                }
            }

            SelectObject(mem_dc, old);
            let _ = DeleteObject(hbmp.into());
            let _ = DeleteDC(mem_dc);
            ReleaseDC(None, screen_dc);

            if bgra_buf.is_empty() {
                return Err("Could not capture readable pixels from that window.".into());
            }

            let out = ocr_bgra_buffer(&bgra_buf, width, height);
            drop(bgra_buf);
            out
        }
    }

    /// Hybrid capture: tries UIA grid -> substantial UIA text -> Windows built-in OCR (never blocked by toolbar chrome).
    pub fn read_window_snapshot(handle: isize, bring_to_front: bool) -> Result<SnapshotData, String> {
        if handle == 0 {
            return Err("No window was selected.".into());
        }
        let hwnd = HWND(handle as *mut c_void);
        unsafe {
            if !IsWindow(Some(hwnd)).as_bool() {
                return Err("That window is no longer open.".into());
            }
            if bring_to_front {
                if IsIconic(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                    thread::sleep(Duration::from_millis(140));
                }
                let _ = SetForegroundWindow(hwnd);
                thread::sleep(Duration::from_millis(90));
            }

            let title = window_title(hwnd);
            if is_sensitive_window_title(&title) {
                return Err("Skipped: window title looks like a private/login/banking screen.".into());
            }

            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let elevated_blocked = is_process_access_denied(pid);
            let exe_path = process_exe_path(pid);
            let (app_name, process_name) = clean_stem_name(exe_path.as_deref(), &title);

            let mut fallback_uia_lines: Vec<String> = Vec::new();

            let _com = ComMtaGuard::enter();
            if let Ok(automation) =
                CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
            {
                if let (Ok(window), Ok(walker)) = (
                    automation.ElementFromHandle(hwnd),
                    automation.ControlViewWalker(),
                ) {
                    // 1. UIA structured grid (exact cells, highest fidelity)
                    if let Ok(Some(grid)) = try_read_uia_grid(&walker, &window) {
                        let raw_lines: Vec<String> = grid
                            .rows
                            .iter()
                            .map(|r| r.join("\t"))
                            .collect();
                        let content_hash = fnv1a_hash(&raw_lines.join("\n"));
                        return Ok(SnapshotData {
                            method: "uia_grid".into(),
                            headers: grid.headers,
                            rows: grid.rows,
                            raw_lines,
                            window_title: title,
                            app_name,
                            process_name,
                            content_hash,
                            truncated: grid.truncated,
                        });
                    }

                    // 2. UIA text/value controls — ONLY short-circuit if content has real retail/tabular density.
                    //    Toolbar/status-bar strings alone must NOT prevent Windows OCR from reading custom GDI grids.
                    let uia_lines = read_uia_text_lines(&walker, &window);
                    if uia_text_looks_substantial(&uia_lines) {
                        let rows: Vec<Vec<String>> = uia_lines
                            .iter()
                            .map(|l| l.split('\t').map(|s| s.trim().to_string()).collect())
                            .collect();
                        let content_hash = fnv1a_hash(&uia_lines.join("\n"));
                        return Ok(SnapshotData {
                            method: "uia_text".into(),
                            headers: Vec::new(),
                            rows,
                            raw_lines: uia_lines,
                            window_title: title,
                            app_name,
                            process_name,
                            content_hash,
                            truncated: false,
                        });
                    }
                    fallback_uia_lines = uia_lines;
                }
            }

            // 3. Built-in Windows 10/11 OCR fallback (offline, $0 cost, for GDI/custom/Canvas POS apps)
            match capture_window_ocr(hwnd) {
                Ok((ocr_rows, ocr_lines)) if !ocr_lines.is_empty() => {
                    let content_hash = fnv1a_hash(&ocr_lines.join("\n"));
                    Ok(SnapshotData {
                        method: "windows_ocr".into(),
                        headers: Vec::new(),
                        rows: ocr_rows,
                        raw_lines: ocr_lines,
                        window_title: title,
                        app_name,
                        process_name,
                        content_hash,
                        truncated: false,
                    })
                }
                ocr_res => {
                    if !fallback_uia_lines.is_empty() {
                        let rows: Vec<Vec<String>> = fallback_uia_lines
                            .iter()
                            .map(|l| l.split('\t').map(|s| s.trim().to_string()).collect())
                            .collect();
                        let content_hash = fnv1a_hash(&fallback_uia_lines.join("\n"));
                        return Ok(SnapshotData {
                            method: "uia_text".into(),
                            headers: Vec::new(),
                            rows,
                            raw_lines: fallback_uia_lines,
                            window_title: title,
                            app_name,
                            process_name,
                            content_hash,
                            truncated: false,
                        });
                    }
                    if elevated_blocked {
                        return Err(
                            "This program is running as Administrator. Close Zeneva, right-click Zeneva → Run as Administrator, and try again."
                                .into(),
                        );
                    }
                    if let Err(err) = ocr_res {
                        return Err(err);
                    }
                    Err(
                        "No readable rows or text were found in that window. Make sure the list is visible on screen."
                            .into(),
                    )
                }
            }
        }
    }

    pub fn cursor_position() -> CursorPoint {
        unsafe {
            let mut pt = POINT::default();
            let _ = GetCursorPos(&mut pt);
            CursorPoint { x: pt.x, y: pt.y }
        }
    }

    fn escape_pressed() -> bool {
        unsafe { (GetAsyncKeyState(VK_ESCAPE.0 as i32) as u16 & 0x8000) != 0 }
    }

    /// Supervised read-only scroll step: supports `"pagedown"` (`VK_NEXT`) and `"wheel"`
    /// (`MOUSEEVENTF_WHEEL`, zero clicks) fallback. Aborts immediately on `Esc` or mouse movement (> 28px).
    pub fn supervised_scroll_step(
        handle: isize,
        anchor_x: Option<i32>,
        anchor_y: Option<i32>,
        scroll_mode: Option<&str>,
    ) -> Result<ScrollStepResult, String> {
        let pt_before = cursor_position();
        if escape_pressed() {
            return Ok(ScrollStepResult {
                aborted: true,
                abort_reason: Some("Stopped because you pressed Esc.".into()),
                snapshot: None,
                cursor_x: pt_before.x,
                cursor_y: pt_before.y,
            });
        }
        if let (Some(ax), Some(ay)) = (anchor_x, anchor_y) {
            if (pt_before.x - ax).abs() > 28 || (pt_before.y - ay).abs() > 28 {
                return Ok(ScrollStepResult {
                    aborted: true,
                    abort_reason: Some("Stopped automatically because you moved your mouse.".into()),
                    snapshot: None,
                    cursor_x: pt_before.x,
                    cursor_y: pt_before.y,
                });
            }
        }

        let hwnd = HWND(handle as *mut c_void);
        let mut watch_anchor_x = anchor_x;
        let mut watch_anchor_y = anchor_y;

        unsafe {
            if !IsWindow(Some(hwnd)).as_bool() {
                return Ok(ScrollStepResult {
                    aborted: true,
                    abort_reason: Some("Target window was closed.".into()),
                    snapshot: None,
                    cursor_x: pt_before.x,
                    cursor_y: pt_before.y,
                });
            }
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if is_process_access_denied(pid) {
                return Err(
                    "This program is running as Administrator so Windows blocks auto-scroll. Right-click Zeneva → Run as Administrator, or use manual copy-and-paste."
                        .into(),
                );
            }

            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
                thread::sleep(Duration::from_millis(120));
            }
            let _ = SetForegroundWindow(hwnd);
            thread::sleep(Duration::from_millis(60));

            let use_wheel = scroll_mode
                .map(|m| m.eq_ignore_ascii_case("wheel"))
                .unwrap_or(false);

            if use_wheel {
                // Position cursor safely over the middle of the target window (no click!) and send scroll wheel
                let mut rect = RECT::default();
                if GetWindowRect(hwnd, &mut rect).is_ok() {
                    let cx = rect.left + (rect.right - rect.left) / 2;
                    let cy = rect.top + (rect.bottom - rect.top) / 2;
                    let _ = SetCursorPos(cx, cy);
                    thread::sleep(Duration::from_millis(20));
                    watch_anchor_x = Some(cx);
                    watch_anchor_y = Some(cy);
                }
                let wheel_input = [INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            mouseData: (-720i32) as u32, // 6 standard wheel notches down
                            dwFlags: MOUSEEVENTF_WHEEL,
                            ..Default::default()
                        },
                    },
                }];
                let _ = SendInput(&wheel_input, size_of::<INPUT>() as i32);
            } else {
                // Send ONLY read-only PageDown (VK_NEXT) — never click or type characters.
                let inputs = [
                    INPUT {
                        r#type: INPUT_KEYBOARD,
                        Anonymous: INPUT_0 {
                            ki: KEYBDINPUT {
                                wVk: VK_NEXT,
                                ..Default::default()
                            },
                        },
                    },
                    INPUT {
                        r#type: INPUT_KEYBOARD,
                        Anonymous: INPUT_0 {
                            ki: KEYBDINPUT {
                                wVk: VK_NEXT,
                                dwFlags: KEYEVENTF_KEYUP,
                                ..Default::default()
                            },
                        },
                    },
                ];
                let _ = SendInput(&inputs, size_of::<INPUT>() as i32);
            }
        }

        // Wait ~360ms in small slices so Esc / mouse-move abort feels instantaneous
        for _ in 0..9 {
            thread::sleep(Duration::from_millis(40));
            let pt_now = cursor_position();
            if escape_pressed() {
                return Ok(ScrollStepResult {
                    aborted: true,
                    abort_reason: Some("Stopped because you pressed Esc.".into()),
                    snapshot: None,
                    cursor_x: pt_now.x,
                    cursor_y: pt_now.y,
                });
            }
            if let (Some(ax), Some(ay)) = (watch_anchor_x, watch_anchor_y) {
                if (pt_now.x - ax).abs() > 28 || (pt_now.y - ay).abs() > 28 {
                    return Ok(ScrollStepResult {
                        aborted: true,
                        abort_reason: Some(
                            "Stopped automatically because you moved your mouse.".into(),
                        ),
                        snapshot: None,
                        cursor_x: pt_now.x,
                        cursor_y: pt_now.y,
                    });
                }
            }
        }

        let snapshot = read_window_snapshot(handle, false)?;
        let pt_after = cursor_position();
        Ok(ScrollStepResult {
            aborted: false,
            abort_reason: None,
            snapshot: Some(snapshot),
            cursor_x: pt_after.x,
            cursor_y: pt_after.y,
        })
    }

    /// Fast visual change probe (<2ms, 230KB DIB): checks if the foreground window matches the
    /// allowlisted `target_process` + `title_filter` + privacy filter, and returns
    /// `(hwnd, title, dhash_64, text_sig_32)` sampled via compact 320x180 `StretchBlt`.
    pub fn foreground_visual_fingerprint(
        target_process: &str,
        title_filter: Option<&str>,
    ) -> Option<(isize, String, u64, u32)> {
        let wanted = target_process.trim().to_ascii_lowercase();
        if wanted.is_empty() {
            return None;
        }
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_invalid() || !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return None;
            }
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == GetCurrentProcessId() {
                return None;
            }
            let exe_path = process_exe_path(pid)?;
            let proc_name = Path::new(&exe_path)
                .file_name()
                .map(|n| n.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            if proc_name != wanted {
                return None;
            }
            let title = window_title(hwnd);
            if title.trim().is_empty()
                || is_noise_window(&title, &proc_name)
                || is_sensitive_window_title(&title)
                || !title_matches_filter(&title, title_filter)
            {
                return None;
            }

            // Downscale straight into a tiny 320x180 (230KB) DIB instead of allocating an 8MB
            // full-screen bitmap every 450ms (36x lower GDI churn on low-end retail laptops).
            const PROBE_W: i32 = 320;
            const PROBE_H: i32 = 180;

            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_err() {
                return Some((hwnd.0 as isize, title, 0, 0));
            }
            let src_w = (rect.right - rect.left).clamp(0, 3840);
            let src_h = (rect.bottom - rect.top).clamp(0, 2400);
            if src_w < 64 || src_h < 48 {
                return Some((hwnd.0 as isize, title, 0, 0));
            }

            let screen_dc = GetDC(None);
            let mem_dc = CreateCompatibleDC(Some(screen_dc));
            if mem_dc.is_invalid() {
                ReleaseDC(None, screen_dc);
                return Some((hwnd.0 as isize, title, 0, 0));
            }
            let _ = SetStretchBltMode(mem_dc, COLORONCOLOR);

            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: PROBE_W,
                    biHeight: -PROBE_H,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };

            let mut bits_ptr: *mut c_void = std::ptr::null_mut();
            let (dhash, text_sig) = if let Ok(hbmp) =
                CreateDIBSection(Some(mem_dc), &bmi, DIB_RGB_COLORS, &mut bits_ptr, None, 0)
            {
                let byte_len = (PROBE_W as usize) * (PROBE_H as usize) * 4;
                let old = SelectObject(mem_dc, hbmp.into());
                let ok = StretchBlt(
                    mem_dc,
                    0,
                    0,
                    PROBE_W,
                    PROBE_H,
                    Some(screen_dc),
                    rect.left,
                    rect.top,
                    src_w,
                    src_h,
                    SRCCOPY,
                )
                .as_bool();
                let sig = if ok {
                    let slice = std::slice::from_raw_parts(bits_ptr as *const u8, byte_len);
                    if frame_has_visual_content(slice) {
                        compute_frame_change_signature(slice, PROBE_W, PROBE_H)
                    } else {
                        (0, 0)
                    }
                } else {
                    (0, 0)
                };
                SelectObject(mem_dc, old);
                let _ = DeleteObject(hbmp.into());
                sig
            } else {
                (0, 0)
            };

            let _ = DeleteDC(mem_dc);
            ReleaseDC(None, screen_dc);
            Some((hwnd.0 as isize, title, dhash, text_sig))
        }
    }

    /// Ultra-lightweight Shadow Mode poll: does nothing (<1ms) unless the active foreground
    /// window belongs to the merchant's explicitly allowlisted `target_process` (and optional
    /// browser tab `title_filter`).
    pub fn poll_foreground_for_process(
        target_process: &str,
        title_filter: Option<&str>,
    ) -> Result<Option<SnapshotData>, String> {
        let wanted = target_process.trim().to_ascii_lowercase();
        if wanted.is_empty() {
            return Ok(None);
        }

        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_invalid() || !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return Ok(None);
            }

            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == GetCurrentProcessId() {
                return Ok(None);
            }

            let Some(exe_path) = process_exe_path(pid) else {
                return Ok(None);
            };
            let proc_name = Path::new(&exe_path)
                .file_name()
                .map(|n| n.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();

            if proc_name != wanted {
                return Ok(None);
            }

            let title = window_title(hwnd);
            if title.trim().is_empty()
                || is_noise_window(&title, &proc_name)
                || is_sensitive_window_title(&title)
                || !title_matches_filter(&title, title_filter)
            {
                return Ok(None);
            }

            match read_window_snapshot(hwnd.0 as isize, false) {
                Ok(snap) => Ok(Some(snap)),
                Err(_) => Ok(None),
            }
        }
    }

    fn find_containers(
        walker: &IUIAutomationTreeWalker,
        root: &IUIAutomationElement,
        wanted: &[(i32, &'static str)],
    ) -> Vec<(IUIAutomationElement, &'static str)> {
        let mut matches = Vec::new();
        let mut frontier = vec![(root.clone(), 0usize)];
        let mut visited = 0usize;

        while let Some((element, depth)) = frontier.pop() {
            visited += 1;
            if visited > MAX_NODES {
                break;
            }

            let kind = control_type(&element);
            if let Some((_, label)) = wanted.iter().find(|(id, _)| *id == kind) {
                matches.push((element, *label));
                continue;
            }

            if depth >= MAX_DEPTH {
                continue;
            }
            for child in children_of(walker, &element, 512) {
                frontier.push((child, depth + 1));
            }
        }

        matches
    }

    fn read_container(
        walker: &IUIAutomationTreeWalker,
        container: &IUIAutomationElement,
        kind: &str,
    ) -> GridData {
        let mut headers: Vec<String> = Vec::new();
        let mut rows: Vec<Vec<String>> = Vec::new();
        let mut truncated = false;

        let top = children_of(walker, container, MAX_ROWS + 64);
        if top.len() >= MAX_ROWS {
            truncated = true;
        }

        for child in &top {
            let child_type = control_type(child);

            if child_type == UIA_HeaderItemControlTypeId.0 {
                headers.push(name_of(child));
                continue;
            }

            let is_row = child_type == UIA_DataItemControlTypeId.0
                || child_type == UIA_ListItemControlTypeId.0;

            if is_row {
                if rows.len() >= MAX_ROWS {
                    truncated = true;
                    continue;
                }
                rows.push(read_row(walker, child));
                continue;
            }

            if headers.is_empty() {
                let grandchildren = children_of(walker, child, MAX_COLS);
                let header_cells: Vec<String> = grandchildren
                    .iter()
                    .filter(|g| control_type(g) == UIA_HeaderItemControlTypeId.0)
                    .map(name_of)
                    .collect();
                if !header_cells.is_empty() {
                    headers = header_cells;
                }
            }
        }

        rows.retain(|row| row.iter().any(|cell| !cell.trim().is_empty()));

        GridData {
            headers,
            rows,
            kind: kind.to_string(),
            truncated,
        }
    }

    fn read_row(walker: &IUIAutomationTreeWalker, row: &IUIAutomationElement) -> Vec<String> {
        let cells: Vec<String> = children_of(walker, row, MAX_COLS)
            .iter()
            .map(name_of)
            .collect();

        if cells.iter().any(|cell| !cell.trim().is_empty()) {
            return cells;
        }
        vec![name_of(row)]
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Tauri Commands
// ─────────────────────────────────────────────────────────────────────────────

#[cfg(target_os = "windows")]
#[tauri::command]
pub async fn list_desktop_windows(app: tauri::AppHandle) -> Result<Vec<imp::WindowInfo>, String> {
    if !crate::stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Err("Desktop window capture is disabled in staging mode.".into());
    }
    tauri::async_runtime::spawn_blocking(imp::list_windows)
        .await
        .map_err(|e| format!("Window scan failed: {e}"))?
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub async fn read_desktop_grid(
    app: tauri::AppHandle,
    handle: isize,
) -> Result<imp::GridData, String> {
    if !crate::stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Err("Desktop window capture is disabled in staging mode.".into());
    }
    tauri::async_runtime::spawn_blocking(move || imp::read_window_grid(handle))
        .await
        .map_err(|e| format!("Grid read failed: {e}"))?
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub async fn read_desktop_snapshot(
    app: tauri::AppHandle,
    handle: isize,
    bring_to_front: Option<bool>,
) -> Result<SnapshotData, String> {
    if !crate::stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Err("Desktop window capture is disabled in staging mode.".into());
    }
    let focus = bring_to_front.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || imp::read_window_snapshot(handle, focus))
        .await
        .map_err(|e| format!("Snapshot read failed: {e}"))?
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn get_cursor_position() -> CursorPoint {
    imp::cursor_position()
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub async fn supervised_scroll_page(
    app: tauri::AppHandle,
    handle: isize,
    anchor_x: Option<i32>,
    anchor_y: Option<i32>,
    scroll_mode: Option<String>,
) -> Result<ScrollStepResult, String> {
    if !crate::stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Err("Supervised auto-scroll is disabled in staging mode.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        imp::supervised_scroll_step(handle, anchor_x, anchor_y, scroll_mode.as_deref())
    })
    .await
    .map_err(|e| format!("Auto-scroll step failed: {e}"))?
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub async fn poll_watched_process(
    app: tauri::AppHandle,
    target_process: String,
    title_filter: Option<String>,
) -> Result<Option<SnapshotData>, String> {
    if !crate::stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || {
        imp::poll_foreground_for_process(&target_process, title_filter.as_deref())
    })
    .await
    .map_err(|e| format!("Shadow poll failed: {e}"))?
}

// ── Native OS-Thread Shadow Daemon (event-responsive 450ms + persistent JSONL disk spool) ──

#[cfg(target_os = "windows")]
mod daemon {
    use super::{
        append_snapshot_to_spool, clear_spool_file, drain_snapshots_from_spool,
        hamming_distance_u64, imp, sanitize_tenant_key, SnapshotData,
    };
    use std::collections::{HashSet, VecDeque};
    use std::path::PathBuf;
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
    use tauri::{Emitter, Manager};

    const MAX_BUFFERED_SNAPSHOTS: usize = 120;
    const MAX_RECENT_HASHES: usize = 350;

    struct DaemonState {
        generation: u64,
        running: bool,
        business_id: String,
        target_process: String,
        title_filter: Option<String>,
        expires_at_ms: i64,
        spool_path: Option<PathBuf>,
        buffer: VecDeque<SnapshotData>,
        recent_hashes: VecDeque<String>,
    }

    impl Default for DaemonState {
        fn default() -> Self {
            Self {
                generation: 0,
                running: false,
                business_id: String::new(),
                target_process: String::new(),
                title_filter: None,
                expires_at_ms: 0,
                spool_path: None,
                buffer: VecDeque::new(),
                recent_hashes: VecDeque::new(),
            }
        }
    }

    static STATE: OnceLock<Mutex<DaemonState>> = OnceLock::new();

    fn state() -> &'static Mutex<DaemonState> {
        STATE.get_or_init(|| Mutex::new(DaemonState::default()))
    }

    /// Per-tenant spool path (`shadow-spool-{sanitized_business_id}.jsonl`) enforcing Law 2.
    fn resolve_spool_path(app: &tauri::AppHandle, business_id: &str) -> Option<PathBuf> {
        let tenant = sanitize_tenant_key(business_id);
        app.path()
            .app_data_dir()
            .ok()
            .map(|dir| dir.join(format!("shadow-spool-{tenant}.jsonl")))
    }

    fn now_ms() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }

    pub fn is_running() -> bool {
        state().lock().map(|g| g.running).unwrap_or(false)
    }

    pub fn start(
        app: tauri::AppHandle,
        business_id: String,
        target_process: String,
        title_filter: Option<String>,
        expires_at_ms: i64,
    ) -> Result<(), String> {
        let tenant_key = sanitize_tenant_key(&business_id);
        let spool = resolve_spool_path(&app, &tenant_key);
        let gen = {
            let mut guard = state().lock().map_err(|_| "Shadow daemon lock poisoned".to_string())?;
            if guard.business_id != tenant_key {
                // Switching businesses MUST discard the previous tenant's RAM buffer (Law 2)
                guard.buffer.clear();
            }
            guard.generation = guard.generation.wrapping_add(1);
            guard.running = true;
            guard.business_id = tenant_key;
            guard.target_process = target_process.trim().to_string();
            guard.title_filter = title_filter
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            guard.expires_at_ms = expires_at_ms;
            guard.spool_path = spool.clone();
            guard.recent_hashes.clear();
            guard.generation
        };

        std::thread::Builder::new()
            .name(format!("zeneva-shadow-{gen}"))
            .spawn(move || {
                let mut last_hwnd: isize = 0;
                let mut last_title = String::new();
                let mut last_dhash: u64 = 0;
                let mut last_text_sig: u32 = 0;
                let mut last_capture_at: Option<Instant> = None;
                let mut last_diag_msg = String::new();
                let mut last_diag_at: Option<Instant> = None;

                loop {
                    // Responsive 450ms cadence (3x150ms slices so stop/restart exits cleanly)
                    for _ in 0..3 {
                        std::thread::sleep(Duration::from_millis(150));
                        let active = state()
                            .lock()
                            .map(|g| g.running && g.generation == gen)
                            .unwrap_or(false);
                        if !active {
                            return;
                        }
                    }

                    let (proc_name, filter, expires, cur_spool) = match state().lock() {
                        Ok(g) if g.running && g.generation == gen => (
                            g.target_process.clone(),
                            g.title_filter.clone(),
                            g.expires_at_ms,
                            g.spool_path.clone(),
                        ),
                        _ => return,
                    };

                    if expires > 0 && now_ms() >= expires {
                        if let Ok(mut g) = state().lock() {
                            if g.generation == gen {
                                g.running = false;
                            }
                        }
                        let _ = app.emit("zeneva://shadow-expired", ());
                        return;
                    }

                    if proc_name.is_empty() {
                        continue;
                    }

                    // Compact 320x180 dual signature probe (<2ms, 230KB DIB)
                    let Some((hwnd, title, dhash, text_sig)) =
                        imp::foreground_visual_fingerprint(&proc_name, filter.as_deref())
                    else {
                        continue;
                    };

                    let window_switched = hwnd != last_hwnd || title != last_title;
                    let dhash_changed = dhash != 0
                        && (last_dhash == 0 || hamming_distance_u64(dhash, last_dhash) >= 2);
                    let text_changed = text_sig != 0 && text_sig != last_text_sig;
                    let heartbeat_due = last_capture_at
                        .map(|t| t.elapsed() >= Duration::from_millis(4500))
                        .unwrap_or(true);

                    // Trigger on layout change, dense text-pixel edit, OR periodic 4.5s foreground heartbeat
                    if !window_switched && !dhash_changed && !text_changed && !heartbeat_due {
                        continue;
                    }

                    // Brief 320ms settle debounce after live visual activity so mid-scroll frames settle cleanly
                    if window_switched || dhash_changed || text_changed {
                        std::thread::sleep(Duration::from_millis(320));
                        let still_active = state()
                            .lock()
                            .map(|g| g.running && g.generation == gen)
                            .unwrap_or(false);
                        if !still_active {
                            return;
                        }
                    }

                    last_hwnd = hwnd;
                    last_title = title;
                    if dhash != 0 {
                        last_dhash = dhash;
                    }
                    if text_sig != 0 {
                        last_text_sig = text_sig;
                    }
                    last_capture_at = Some(Instant::now());

                    match imp::read_window_snapshot(hwnd, false) {
                        Ok(snap) => {
                            if !last_diag_msg.is_empty() {
                                last_diag_msg.clear();
                                let _ = app.emit("zeneva://shadow-diagnostic", "");
                            }
                            if snap.content_hash.is_empty() {
                                continue;
                            }
                            let should_emit = if let Ok(mut g) = state().lock() {
                                if !g.running || g.generation != gen {
                                    return;
                                }
                                if g.recent_hashes.iter().any(|h| h == &snap.content_hash) {
                                    false
                                } else {
                                    g.recent_hashes.push_back(snap.content_hash.clone());
                                    while g.recent_hashes.len() > MAX_RECENT_HASHES {
                                        g.recent_hashes.pop_front();
                                    }
                                    g.buffer.push_back(snap.clone());
                                    while g.buffer.len() > MAX_BUFFERED_SNAPSHOTS {
                                        g.buffer.pop_front();
                                    }
                                    true
                                }
                            } else {
                                false
                            };

                            if should_emit {
                                if let Some(ref sp) = cur_spool {
                                    append_snapshot_to_spool(sp, &snap);
                                }
                                let _ = app.emit("zeneva://shadow-snapshot", &snap);
                            }
                        }
                        Err(err) => {
                            // Surface actionable UAC / Windows OCR diagnostics instead of failing silently
                            let lower = err.to_ascii_lowercase();
                            let actionable = lower.contains("administrator")
                                || lower.contains("ocr")
                                || lower.contains("language pack");
                            if actionable {
                                let due = last_diag_msg != err
                                    || last_diag_at
                                        .map(|t| t.elapsed() >= Duration::from_secs(30))
                                        .unwrap_or(true);
                                if due {
                                    last_diag_msg = err.clone();
                                    last_diag_at = Some(Instant::now());
                                    let _ = app.emit("zeneva://shadow-diagnostic", &err);
                                }
                            }
                        }
                    }
                }
            })
            .map_err(|e| format!("Could not spawn Shadow Watch thread: {e}"))?;

        Ok(())
    }

    pub fn stop() {
        if let Ok(mut g) = state().lock() {
            g.running = false;
            g.generation = g.generation.wrapping_add(1);
        }
    }

    pub fn drain_buffer(app: &tauri::AppHandle, business_id: &str) -> Vec<SnapshotData> {
        let tenant_key = sanitize_tenant_key(business_id);
        let mut out = Vec::new();
        let mut seen = HashSet::new();

        // Drain ONLY this tenant's persistent disk spool (mutex-serialized against daemon appends)
        if let Some(spool) = resolve_spool_path(app, &tenant_key) {
            for snap in drain_snapshots_from_spool(&spool) {
                if !snap.content_hash.is_empty() && seen.insert(snap.content_hash.clone()) {
                    out.push(snap);
                }
            }
        }

        // Drain RAM buffer ONLY if it belongs to this exact tenant
        if let Ok(mut g) = state().lock() {
            if g.business_id == tenant_key {
                for snap in g.buffer.drain(..) {
                    if !snap.content_hash.is_empty() && seen.insert(snap.content_hash.clone()) {
                        out.push(snap);
                    }
                }
            }
        }
        out
    }

    pub fn clear_spool(app: &tauri::AppHandle, business_id: &str) {
        let tenant_key = sanitize_tenant_key(business_id);
        if let Ok(mut g) = state().lock() {
            if g.business_id == tenant_key {
                g.buffer.clear();
                g.recent_hashes.clear();
            }
        }
        if let Some(spool) = resolve_spool_path(app, &tenant_key) {
            clear_spool_file(&spool);
        }
    }
}

/// Exposed to `lib.rs` so `CloseRequested` ONLY hides Zeneva to the system tray while
/// 48-Hour Shadow Watch is actively running — preserving normal close behavior otherwise.
pub fn is_shadow_daemon_active() -> bool {
    #[cfg(target_os = "windows")]
    {
        daemon::is_running()
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn start_shadow_daemon(
    app: tauri::AppHandle,
    business_id: String,
    target_process: String,
    title_filter: Option<String>,
    expires_at_ms: i64,
) -> Result<(), String> {
    if !crate::stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Err("Shadow Watch daemon is disabled in staging mode.".into());
    }
    daemon::start(app, business_id, target_process, title_filter, expires_at_ms)
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn stop_shadow_daemon(app: tauri::AppHandle) -> Result<(), String> {
    if !crate::stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Ok(());
    }
    daemon::stop();
    Ok(())
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn drain_shadow_buffer(app: tauri::AppHandle, business_id: String) -> Vec<SnapshotData> {
    if !crate::stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Vec::new();
    }
    daemon::drain_buffer(&app, &business_id)
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn clear_shadow_spool(app: tauri::AppHandle, business_id: String) -> Result<(), String> {
    if !crate::stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Ok(());
    }
    daemon::clear_spool(&app, &business_id);
    Ok(())
}

// ── Non-Windows stubs ──

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub async fn list_desktop_windows(_app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    Err("Reading another program's window is only available on Windows.".into())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub async fn read_desktop_grid(
    _app: tauri::AppHandle,
    _handle: isize,
) -> Result<serde_json::Value, String> {
    Err("Reading another program's window is only available on Windows.".into())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub async fn read_desktop_snapshot(
    _app: tauri::AppHandle,
    _handle: isize,
    _bring_to_front: Option<bool>,
) -> Result<SnapshotData, String> {
    Err("Reading another program's window is only available on Windows.".into())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn get_cursor_position() -> CursorPoint {
    CursorPoint { x: 0, y: 0 }
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub async fn supervised_scroll_page(
    _app: tauri::AppHandle,
    _handle: isize,
    _anchor_x: Option<i32>,
    _anchor_y: Option<i32>,
    _scroll_mode: Option<String>,
) -> Result<ScrollStepResult, String> {
    Err("Supervised auto-scroll is only available on Windows.".into())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub async fn poll_watched_process(
    _app: tauri::AppHandle,
    _target_process: String,
    _title_filter: Option<String>,
) -> Result<Option<SnapshotData>, String> {
    Ok(None)
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn start_shadow_daemon(
    _app: tauri::AppHandle,
    _business_id: String,
    _target_process: String,
    _title_filter: Option<String>,
    _expires_at_ms: i64,
) -> Result<(), String> {
    Err("48-Hour Shadow Watch is only available on Windows.".into())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn stop_shadow_daemon(_app: tauri::AppHandle) -> Result<(), String> {
    Ok(())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn drain_shadow_buffer(_app: tauri::AppHandle, _business_id: String) -> Vec<SnapshotData> {
    Vec::new()
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn clear_shadow_spool(_app: tauri::AppHandle, _business_id: String) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_siw_and_os_noise_windows() {
        assert!(is_noise_window("com.zeneva.app-siw", "zeneva.exe"));
        assert!(is_noise_window("com.nethelm.app-siw", "nethelm.exe"));
        assert!(is_noise_window("Windows Input Experience", "TextInputHost.exe"));
        assert!(is_noise_window("Program Manager", "explorer.exe"));
        assert!(!is_noise_window("Inventory.xlsx - Excel", "EXCEL.EXE"));
        assert!(!is_noise_window("QuickBooks Point of Sale", "QBPOS.exe"));
    }

    #[test]
    fn blocks_sensitive_banking_and_password_titles() {
        assert!(is_sensitive_window_title("GTBank Internet Banking - Chrome"));
        assert!(is_sensitive_window_title("1Password Vault"));
        assert!(is_sensitive_window_title("Sign in - Google Accounts"));
        assert!(is_sensitive_window_title("New Incognito Window"));
        assert!(!is_sensitive_window_title("Loyverse Back Office — Item List"));
        assert!(!is_sensitive_window_title("TallyPrime — Stock Summary"));
    }

    #[test]
    fn clusters_ocr_words_into_aligned_columns() {
        let words = vec![
            PositionedWord { x: 10.0, y: 20.0, width: 40.0, height: 14.0, text: "Peak".into() },
            PositionedWord { x: 55.0, y: 21.0, width: 32.0, height: 14.0, text: "Milk".into() },
            PositionedWord { x: 220.0, y: 20.0, width: 45.0, height: 14.0, text: "4500".into() },
            PositionedWord { x: 340.0, y: 20.0, width: 20.0, height: 14.0, text: "12".into() },
            PositionedWord { x: 10.0, y: 46.0, width: 36.0, height: 14.0, text: "Milo".into() },
            PositionedWord { x: 51.0, y: 46.0, width: 38.0, height: 14.0, text: "400g".into() },
            PositionedWord { x: 220.0, y: 47.0, width: 45.0, height: 14.0, text: "5200".into() },
            PositionedWord { x: 340.0, y: 46.0, width: 16.0, height: 14.0, text: "8".into() },
        ];
        let (rows, raw_lines) = cluster_ocr_words_to_rows(words);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0], vec!["Peak Milk", "4500", "12"]);
        assert_eq!(rows[1], vec!["Milo 400g", "5200", "8"]);
        assert_eq!(raw_lines[0], "Peak Milk\t4500\t12");
    }

    #[test]
    fn fnv1a_hash_distinguishes_changed_pages() {
        let a = fnv1a_hash("Peak Milk\t4500\t12");
        let b = fnv1a_hash("Peak Milk\t4500\t13");
        assert_ne!(a, b);
        assert_eq!(a, fnv1a_hash("Peak Milk\t4500\t12"));
    }

    #[test]
    fn toolbar_chrome_does_not_block_windows_ocr() {
        let toolbar_only: Vec<String> = vec![
            "File".into(),
            "Edit".into(),
            "View".into(),
            "Inventory".into(),
            "Ready".into(),
            "Branch Main".into(),
        ];
        assert!(!uia_text_looks_substantial(&toolbar_only));

        let real_product_form: Vec<String> = vec![
            "Edit Product".into(),
            "Product Name: Peak Milk 400g".into(),
            "SKU: PK-400".into(),
            "Selling Price: 4500".into(),
            "Cost Price: 3900".into(),
            "Stock: 24".into(),
        ];
        assert!(uia_text_looks_substantial(&real_product_form));
    }

    #[test]
    fn browser_title_filter_scopes_shadow_watch() {
        assert!(title_matches_filter("Loyverse Back Office — Items - Google Chrome", Some("loyverse")));
        assert!(!title_matches_filter("(4) WhatsApp - Google Chrome", Some("loyverse")));
        assert!(title_matches_filter("Any Window", None));
        assert!(title_matches_filter("Any Window", Some("   ")));
    }

    #[test]
    fn rejects_blank_white_black_and_gray_printwindow_frames() {
        let solid_black = vec![0u8; 256 * 256 * 4];
        let solid_white = vec![255u8; 256 * 256 * 4];
        let mut solid_dark_gray = Vec::with_capacity(256 * 256 * 4);
        for _ in 0..(256 * 256) {
            solid_dark_gray.extend_from_slice(&[30, 30, 30, 255]);
        }
        assert!(!frame_has_visual_content(&solid_black));
        assert!(!frame_has_visual_content(&solid_white));
        assert!(!frame_has_visual_content(&solid_dark_gray));

        // Crisp 2-color monochrome black-text-on-white legacy POS band passes variance check
        let mut mono_ui = vec![255u8; 256 * 256 * 4];
        for row in 20..44 {
            for col in 16..200 {
                let off = (row * 256 + col) * 4;
                mono_ui[off] = 0;
                mono_ui[off + 1] = 0;
                mono_ui[off + 2] = 0;
            }
        }
        assert!(frame_has_visual_content(&mono_ui));
    }

    /// Live Windows 10/11 WinRT `Windows.Media.Ocr` + COM MTA + GDI end-to-end test!
    /// Renders a real 2-row legacy POS table onto a Windows DIB with GDI `TextOutW` and
    /// feeds it through the REAL `OcrEngine::RecognizeAsync().get()` pipeline.
    #[cfg(target_os = "windows")]
    #[test]
    fn live_windows_winrt_ocr_engine_reads_rendered_pos_table() {
        use std::ffi::c_void;
        use std::mem::size_of;
        use windows::Win32::Graphics::Gdi::{
            CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject, GetDC,
            ReleaseDC, SelectObject, SetBkColor, SetTextColor, TextOutW, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DEFAULT_PITCH,
            DIB_RGB_COLORS, FF_SWISS, OUT_DEFAULT_PRECIS, PROOF_QUALITY,
        };
        use windows::Win32::Foundation::COLORREF;
        use windows::core::PCWSTR;

        const W: i32 = 900;
        const H: i32 = 220;

        let bgra = unsafe {
            let screen_dc = GetDC(None);
            let mem_dc = CreateCompatibleDC(Some(screen_dc));
            assert!(!mem_dc.is_invalid());

            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: W,
                    biHeight: -H,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };

            let mut bits_ptr: *mut c_void = std::ptr::null_mut();
            let hbmp = CreateDIBSection(Some(mem_dc), &bmi, DIB_RGB_COLORS, &mut bits_ptr, None, 0)
                .expect("CreateDIBSection should succeed");
            let byte_len = (W as usize) * (H as usize) * 4;
            // Pure white background (BGRA = 255,255,255,255)
            std::ptr::write_bytes(bits_ptr as *mut u8, 255, byte_len);

            let old_bmp = SelectObject(mem_dc, hbmp.into());
            let face: Vec<u16> = "Segoe UI\0".encode_utf16().collect();
            let hfont = CreateFontW(
                28,
                0,
                0,
                0,
                400,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                PROOF_QUALITY,
                (DEFAULT_PITCH.0 | FF_SWISS.0) as u32,
                PCWSTR(face.as_ptr()),
            );
            let old_font = SelectObject(mem_dc, hfont.into());
            SetBkColor(mem_dc, COLORREF(0x00FF_FFFF));
            SetTextColor(mem_dc, COLORREF(0x0000_0000));

            let draw = |x: i32, y: i32, s: &str| {
                let wide: Vec<u16> = s.encode_utf16().collect();
                let _ = TextOutW(mem_dc, x, y, &wide);
            };
            draw(30, 30, "Product Name");
            draw(380, 30, "Price");
            draw(580, 30, "Stock");
            draw(30, 85, "Peak Milk 400g");
            draw(380, 85, "4500");
            draw(580, 85, "24");
            draw(30, 140, "Milo Tin 500g");
            draw(380, 140, "6200");
            draw(580, 140, "15");

            let mut buf = std::slice::from_raw_parts(bits_ptr as *const u8, byte_len).to_vec();
            for px in buf.chunks_exact_mut(4) {
                px[3] = 255;
            }

            SelectObject(mem_dc, old_font);
            SelectObject(mem_dc, old_bmp);
            let _ = DeleteObject(hfont.into());
            let _ = DeleteObject(hbmp.into());
            let _ = DeleteDC(mem_dc);
            ReleaseDC(None, screen_dc);
            buf
        };

        assert!(
            frame_has_visual_content(&bgra),
            "GDI-rendered POS table must pass visual variance check"
        );

        let (rows, raw_lines) =
            imp::ocr_bgra_buffer(&bgra, W, H).expect("Real Windows.Media.Ocr should succeed on MTA without deadlock");
        let joined = raw_lines.join("\n").to_ascii_lowercase();
        assert!(rows.len() >= 3, "expected at least 3 clustered rows, got: {raw_lines:?}");
        assert!(joined.contains("peak") && joined.contains("4500"), "expected Peak Milk 4500 in OCR output: {raw_lines:?}");
        assert!(joined.contains("milo") && joined.contains("6200"), "expected Milo 6200 in OCR output: {raw_lines:?}");
    }

    #[test]
    fn perceptual_hash_detects_real_change_and_ignores_identical_frames() {
        let mut frame_a = vec![240u8; 320 * 180 * 4];
        for y in 20..70 {
            for x in 20..150 {
                let off = (y * 320 + x) * 4;
                frame_a[off] = 20;
                frame_a[off + 1] = 20;
                frame_a[off + 2] = 20;
            }
        }
        let ha = compute_perceptual_frame_hash(&frame_a, 320, 180);
        assert_eq!(hamming_distance_u64(ha, compute_perceptual_frame_hash(&frame_a, 320, 180)), 0);

        let mut frame_b = vec![240u8; 320 * 180 * 4];
        for y in 95..165 {
            for x in 170..305 {
                let off = (y * 320 + x) * 4;
                frame_b[off] = 15;
                frame_b[off + 1] = 15;
                frame_b[off + 2] = 15;
            }
        }
        let hb = compute_perceptual_frame_hash(&frame_b, 320, 180);
        assert!(hamming_distance_u64(ha, hb) >= 3, "distinct screen layouts should diverge in dHash");
    }

    #[test]
    fn upscale_bgra_2x_doubles_dimensions_and_keeps_opaque_alpha() {
        let mut src = vec![255u8; 10 * 8 * 4];
        src[0] = 0;
        src[1] = 0;
        src[2] = 0;
        let (up, uw, uh) = upscale_bgra_2x(&src, 10, 8);
        assert_eq!((uw, uh), (20, 16));
        assert_eq!(up.len(), 20 * 16 * 4);
        assert_eq!(up[0], 0);
        assert_eq!(up[3], 255);
        assert_eq!(up[(15 * 20 + 19) * 4], 255);
    }

    #[test]
    fn ocr_clustering_strips_left_sidebar_before_building_table_rows() {
        let words = vec![
            // Left nav sidebar (x = 18..98)
            PositionedWord { x: 18.0, y: 20.0, width: 72.0, height: 14.0, text: "Dashboard".into() },
            PositionedWord { x: 18.0, y: 50.0, width: 68.0, height: 14.0, text: "Inventory".into() },
            PositionedWord { x: 18.0, y: 80.0, width: 42.0, height: 14.0, text: "Sales".into() },
            PositionedWord { x: 18.0, y: 110.0, width: 58.0, height: 14.0, text: "Settings".into() },
            // Right-hand main product grid (x = 240..760)
            PositionedWord { x: 240.0, y: 20.0, width: 56.0, height: 14.0, text: "Product".into() },
            PositionedWord { x: 480.0, y: 20.0, width: 38.0, height: 14.0, text: "Price".into() },
            PositionedWord { x: 650.0, y: 20.0, width: 40.0, height: 14.0, text: "Stock".into() },
            PositionedWord { x: 240.0, y: 50.0, width: 38.0, height: 14.0, text: "Peak".into() },
            PositionedWord { x: 282.0, y: 50.0, width: 32.0, height: 14.0, text: "Milk".into() },
            PositionedWord { x: 480.0, y: 50.0, width: 42.0, height: 14.0, text: "4800".into() },
            PositionedWord { x: 650.0, y: 50.0, width: 22.0, height: 14.0, text: "24".into() },
            PositionedWord { x: 240.0, y: 80.0, width: 36.0, height: 14.0, text: "Milo".into() },
            PositionedWord { x: 280.0, y: 80.0, width: 36.0, height: 14.0, text: "500g".into() },
            PositionedWord { x: 480.0, y: 80.0, width: 42.0, height: 14.0, text: "6200".into() },
            PositionedWord { x: 650.0, y: 80.0, width: 22.0, height: 14.0, text: "19".into() },
        ];
        let (rows, _) = cluster_ocr_words_to_rows(words);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0], vec!["Product", "Price", "Stock"]);
        assert_eq!(rows[1], vec!["Peak Milk", "4800", "24"]);
        assert_eq!(rows[2], vec!["Milo 500g", "6200", "19"]);
    }

    #[test]
    fn spool_jsonl_roundtrip_and_drain_truncates_cleanly() {
        let tmp = std::env::temp_dir().join(format!("zeneva-spool-test-{}.jsonl", std::process::id()));
        clear_spool_file(&tmp);
        let snap = SnapshotData {
            method: "windows_ocr".into(),
            headers: vec!["Item".into(), "Price".into()],
            rows: vec![vec!["Peak Milk".into(), "4800".into()]],
            raw_lines: vec!["Peak Milk\t4800".into()],
            window_title: "TallyPrime".into(),
            app_name: "TallyPrime".into(),
            process_name: "tally.exe".into(),
            content_hash: "abc123:14".into(),
            truncated: false,
        };
        append_snapshot_to_spool(&tmp, &snap);
        let drained = drain_snapshots_from_spool(&tmp);
        assert_eq!(drained.len(), 1);
        assert_eq!(drained[0].content_hash, "abc123:14");
        assert!(drain_snapshots_from_spool(&tmp).is_empty(), "second drain must be empty");
        clear_spool_file(&tmp);
    }

    #[test]
    fn dense_frame_signature_catches_small_white_table_row_edit() {
        let mut a = vec![255u8; 320 * 180 * 4];
        let mut b = vec![255u8; 320 * 180 * 4];
        // Draw a thin black text row at y=80 on a pure-white table
        for x in 40..120 {
            let off = (80 * 320 + x) * 4;
            a[off] = 10; a[off + 1] = 10; a[off + 2] = 10;
        }
        // Edit just 24px of text in row y=80 (like changing price 4500 -> 4800)
        for x in 40..96 {
            let off = (80 * 320 + x) * 4;
            b[off] = 10; b[off + 1] = 10; b[off + 2] = 10;
        }
        for x in 140..176 {
            let off = (80 * 320 + x) * 4;
            b[off] = 10; b[off + 1] = 10; b[off + 2] = 10;
        }
        let (_, sig_a) = compute_frame_change_signature(&a, 320, 180);
        let (_, sig_a2) = compute_frame_change_signature(&a, 320, 180);
        let (_, sig_b) = compute_frame_change_signature(&b, 320, 180);
        assert_eq!(sig_a, sig_a2, "identical white table frame must have stable checksum");
        assert_ne!(sig_a, sig_b, "small text edit on white POS table must flip text checksum");
    }

    #[test]
    fn ocr_clustering_strips_right_touchscreen_pos_numpad() {
        let words = vec![
            // Left cart/product table (x = 20..420)
            PositionedWord { x: 20.0, y: 20.0, width: 40.0, height: 14.0, text: "Peak".into() },
            PositionedWord { x: 64.0, y: 20.0, width: 32.0, height: 14.0, text: "Milk".into() },
            PositionedWord { x: 280.0, y: 20.0, width: 42.0, height: 14.0, text: "4800".into() },
            PositionedWord { x: 20.0, y: 50.0, width: 36.0, height: 14.0, text: "Milo".into() },
            PositionedWord { x: 60.0, y: 50.0, width: 36.0, height: 14.0, text: "500g".into() },
            PositionedWord { x: 280.0, y: 50.0, width: 42.0, height: 14.0, text: "6200".into() },
            // Right touchscreen numpad panel (x = 560..700)
            PositionedWord { x: 560.0, y: 20.0, width: 16.0, height: 14.0, text: "7".into() },
            PositionedWord { x: 610.0, y: 20.0, width: 16.0, height: 14.0, text: "8".into() },
            PositionedWord { x: 660.0, y: 20.0, width: 16.0, height: 14.0, text: "9".into() },
            PositionedWord { x: 560.0, y: 50.0, width: 16.0, height: 14.0, text: "4".into() },
            PositionedWord { x: 610.0, y: 50.0, width: 16.0, height: 14.0, text: "5".into() },
            PositionedWord { x: 660.0, y: 50.0, width: 30.0, height: 14.0, text: "Pay".into() },
        ];
        let (rows, _) = cluster_ocr_words_to_rows(words);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0], vec!["Peak Milk", "4800"]);
        assert_eq!(rows[1], vec!["Milo 500g", "6200"]);
    }

    #[test]
    fn sanitize_tenant_key_prevents_traversal_and_isolates_tenants() {
        assert_eq!(sanitize_tenant_key("../../etc/passwd"), "etcpasswd");
        assert_eq!(sanitize_tenant_key("   "), "default");
        assert_ne!(sanitize_tenant_key("biz_store_A"), sanitize_tenant_key("biz_store_B"));
    }
}
