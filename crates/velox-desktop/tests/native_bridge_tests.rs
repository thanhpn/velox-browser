//! Cầu nối shell UI ↔ lớp native (CEF): shell báo vùng cần vẽ trang web, native báo ngược URL/tiêu đề.

use std::sync::{Arc, Mutex};

use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use velox_desktop::{Host, HostOptions, NativeLayout, NativeViewSink};

/// Gửi 1 request HTTP/1.1 tối giản, trả (status, body).
async fn http(base_url: &str, method: &str, path: &str, body: &str) -> (u16, String) {
    let addr = base_url.trim_start_matches("http://");
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(req.as_bytes()).await.unwrap();
    let mut raw = String::new();
    stream.read_to_string(&mut raw).await.unwrap();
    let status = raw[9..12].parse().unwrap();
    let body = raw.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
    (status, body)
}

async fn start(native: Option<NativeViewSink>) -> (String, velox_desktop::HostHandle) {
    let host = Host::bind(HostOptions { in_memory: true, data_dir: None }, native).await;
    let base_url = host.base_url.clone();
    let handle = host.handle();
    tokio::spawn(host.serve());
    (base_url, handle)
}

#[tokio::test]
async fn native_views_are_forwarded_to_sink() {
    let received: Arc<Mutex<Option<NativeLayout>>> = Arc::default();
    let sink_received = received.clone();
    let sink: NativeViewSink = Arc::new(move |layout| *sink_received.lock().unwrap() = Some(layout));
    let (base, _) = start(Some(sink)).await;

    let body = r#"{"views":[{"tabId":"t1","url":"https://example.com/","x":10,"y":20,"width":300,"height":200}],"liveTabIds":["t1","t2"]}"#;
    let (status, _) = http(&base, "POST", "/api/native/views", body).await;

    assert_eq!(status, 204);
    let layout = received.lock().unwrap().clone().unwrap();
    assert_eq!(layout.live_tab_ids, ["t1", "t2"]);
    let views = layout.views;
    assert_eq!(views.len(), 1);
    assert_eq!(views[0].tab_id, "t1");
    assert_eq!(views[0].url, "https://example.com/");
    assert_eq!((views[0].x, views[0].y, views[0].width, views[0].height), (10, 20, 300, 200));
}

#[tokio::test]
async fn native_views_without_native_layer_is_404() {
    let (base, _) = start(None).await;
    let (status, _) = http(&base, "POST", "/api/native/views", r#"{"views":[],"liveTabIds":[]}"#).await;
    assert_eq!(status, 404);
}

#[tokio::test]
async fn reported_navigation_updates_tab_in_state() {
    let (base, handle) = start(None).await;
    let (_, body) = http(&base, "GET", "/api/state", "").await;
    let state: Value = serde_json::from_str(&body).unwrap();
    let tab_id = state["activeTabId"].as_str().unwrap().to_string();

    handle.report_tab_navigated(&tab_id, Some("https://example.org/page"), Some("Example Page"));

    let (_, body) = http(&base, "GET", "/api/state", "").await;
    let state: Value = serde_json::from_str(&body).unwrap();
    let tab = state["tabs"].as_array().unwrap().iter().find(|t| t["id"] == tab_id.as_str()).unwrap();
    assert_eq!(tab["url"], "https://example.org/page");
    assert_eq!(tab["title"], "Example Page");
}

#[tokio::test]
async fn shield_blocks_tracker_requests_and_counts_them() {
    let (base, handle) = start(None).await;
    let blocked_count = |body: String| serde_json::from_str::<Value>(&body).unwrap()["blockedRequestsCount"].as_u64().unwrap();
    let before = blocked_count(http(&base, "GET", "/api/state", "").await.1);

    assert!(handle.should_block_request("https://securepubads.g.doubleclick.net/pixel.js"));
    assert!(!handle.should_block_request("https://en.wikipedia.org/wiki/Rust_(programming_language)"));

    let after = blocked_count(http(&base, "GET", "/api/state", "").await.1);
    assert_eq!(after, before + 1);
}
