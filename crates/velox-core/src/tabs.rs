use serde::Serialize;

pub const GUARD_AUDIO_VIDEO: u8 = 1 << 0;
pub const GUARD_WEBRTC: u8 = 1 << 1;
pub const GUARD_DIRTY_FORM: u8 = 1 << 2;
pub const GUARD_SPACE_KEEP_ALIVE: u8 = 1 << 3;
pub const GUARD_ACTIVE_DOWNLOAD: u8 = 1 << 4;
pub const GUARD_PINNED_OR_SPLIT: u8 = 1 << 5;

#[derive(Debug, Clone)]
pub struct TabFreezeInput {
    pub tab_id: String,
    pub ram_mb: f64,
    pub revisit_count: u32,
    pub idle_minutes: f64,
    pub graph_degree: u32,
    pub guard_mask: u8,
}

#[derive(Debug, Clone)]
pub struct TabFreezeEvaluation {
    pub tab_id: String,
    pub protected: bool,
    pub utility: f64,
    pub freeze_priority: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryBudgetSummary {
    pub active_tabs: usize,
    pub frozen_tabs: usize,
    pub traditional_ram_mb: i64,
    pub velox_ram_mb: i64,
    pub savings_percent: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct CursorSample {
    pub x: f64,
    pub y: f64,
    pub t_ms: f64,
}

#[derive(Debug, Clone)]
pub struct TargetRect {
    pub id: String,
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

pub fn build_guard_mask(
    playing_media: bool,
    active_webrtc: bool,
    dirty_form: bool,
    space_keep_alive: bool,
    downloading: bool,
    pinned_or_in_split: bool,
) -> u8 {
    let mut m = 0u8;
    if playing_media {
        m |= GUARD_AUDIO_VIDEO;
    }
    if active_webrtc {
        m |= GUARD_WEBRTC;
    }
    if dirty_form {
        m |= GUARD_DIRTY_FORM;
    }
    if space_keep_alive {
        m |= GUARD_SPACE_KEEP_ALIVE;
    }
    if downloading {
        m |= GUARD_ACTIVE_DOWNLOAD;
    }
    if pinned_or_in_split {
        m |= GUARD_PINNED_OR_SPLIT;
    }
    m
}

pub fn evaluate_tab_freeze_score(tab: &TabFreezeInput) -> TabFreezeEvaluation {
    let utility = 0.45 * (1.0 + f64::from(tab.revisit_count)).ln()
        + 0.40 * (-0.08 * tab.idle_minutes.max(0.0)).exp()
        + 0.15 * f64::from(tab.graph_degree);

    if tab.guard_mask != 0 {
        return TabFreezeEvaluation {
            tab_id: tab.tab_id.clone(),
            protected: true,
            utility,
            freeze_priority: f64::NEG_INFINITY,
        };
    }

    let ram_term = tab.ram_mb.max(1.0).powf(1.15);
    TabFreezeEvaluation {
        tab_id: tab.tab_id.clone(),
        protected: false,
        utility,
        freeze_priority: ram_term / (utility + 0.05),
    }
}

pub fn rank_eviction_candidates(tabs: &[TabFreezeInput]) -> Vec<TabFreezeEvaluation> {
    let mut out: Vec<_> = tabs
        .iter()
        .map(evaluate_tab_freeze_score)
        .filter(|e| !e.protected)
        .collect();
    out.sort_by(|a, b| b.freeze_priority.total_cmp(&a.freeze_priority));
    out
}

pub fn compute_memory_budget_report(tabs: &[(bool, f64)]) -> MemoryBudgetSummary {
    let active_tabs = tabs.iter().filter(|(f, _)| !*f).count();
    let frozen_tabs = tabs.iter().filter(|(f, _)| *f).count();
    let traditional_ram_mb = tabs
        .iter()
        .map(|(_, ram)| ram.max(150.0))
        .sum::<f64>()
        .max(150.0)
        + 150.0;
    let active_velox = tabs
        .iter()
        .filter(|(f, _)| !*f)
        .map(|(_, ram)| ram * 0.69)
        .sum::<f64>();
    let frozen_stubs = (frozen_tabs as f64 * 48.0) / 1024.0;
    let velox_ram_mb = (active_velox + frozen_stubs + 225.0).round();
    let savings_percent =
        (((traditional_ram_mb - velox_ram_mb) / traditional_ram_mb) * 1000.0).round() / 10.0;

    MemoryBudgetSummary {
        active_tabs,
        frozen_tabs,
        traditional_ram_mb: traditional_ram_mb.round() as i64,
        velox_ram_mb: velox_ram_mb as i64,
        savings_percent: savings_percent.max(0.0),
    }
}

pub fn predict_target_hit_from_samples<'a>(
    samples: &[CursorSample; 3],
    targets: &'a [TargetRect],
) -> Option<(&'a str, u64)> {
    let [p0, p1, p2] = samples;
    let dt1 = (p1.t_ms - p0.t_ms).max(1.0);
    let dt2 = (p2.t_ms - p1.t_ms).max(1.0);
    let v1x = (p1.x - p0.x) / dt1;
    let v1y = (p1.y - p0.y) / dt1;
    let v2x = (p2.x - p1.x) / dt2;
    let v2y = (p2.y - p1.y) / dt2;

    if v2x * v2x + v2y * v2y < 0.0025 {
        return None;
    }
    let ax = (v2x - v1x) / dt2;
    let ay = (v2y - v1y) / dt2;
    if ax * v2x + ay * v2y >= 0.0 {
        return None;
    }

    for horizon in [100u64, 125, 150] {
        let px = p2.x + v2x * (horizon as f64);
        let py = p2.y + v2y * (horizon as f64);
        for t in targets {
            if px >= t.left && px <= t.right && py >= t.top && py <= t.bottom {
                return Some((&t.id, horizon));
            }
        }
    }
    None
}
