package com.velox.browser.ui

import android.annotation.SuppressLint
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.velox.browser.core.AndroidOmniboxClassifier
import com.velox.browser.core.AndroidShieldFilter
import java.io.ByteArrayInputStream

enum class AndroidCopilotSnap { NONE, PEEK_22, HALF_55, EXPANDED_92 }

/**
 * 1-Thumb Adaptive Material 3 Browser Screen with Space ProfileStore Isolation,
 * Scroll-Compact 36dp Pill, 3-Snap Copilot Bottom Sheet & Pre-DOM Adblock Hook.
 */
@OptIn(ExperimentalMaterial3Api::class)
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun VeloxBrowserScreen(
    activeSpaceId: String,
    initialUrl: String,
    onAskAi: (String, String) -> Unit
) {
    var omniboxText by remember { mutableStateOf(initialUrl) }
    var currentUrl by remember { mutableStateOf(AndroidShieldFilter.stripTrackingParams(initialUrl)) }
    var blockedCount by remember { mutableIntStateOf(0) }
    var isCompactPill by remember { mutableStateOf(false) }
    var copilotSnap by remember { mutableStateOf(AndroidCopilotSnap.NONE) }
    var glanceUrl by remember { mutableStateOf<String?>(null) }

    Box(modifier = Modifier.fillMaxSize()) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { context ->
                WebView(context).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true

                    // Multi-Space ProfileStore Isolation (AndroidX WebKit)
                    if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                        runCatching {
                            val profile = ProfileStore.getInstance().getOrCreateProfile("space_$activeSpaceId")
                            WebViewCompat.setProfile(this, profile.name)
                        }
                    }

                    setOnScrollChangeListener { _, _, scrollY, _, oldScrollY ->
                        if (scrollY - oldScrollY > 24) isCompactPill = true
                        else if (scrollY - oldScrollY < -12) isCompactPill = false
                    }

                    webViewClient = object : WebViewClient() {
                        override fun shouldInterceptRequest(
                            view: WebView?,
                            request: WebResourceRequest?
                        ): WebResourceResponse? {
                            val reqUrl = request?.url?.toString() ?: return null
                            if (AndroidShieldFilter.shouldBlockUrl(reqUrl)) {
                                blockedCount++
                                return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                            }
                            return super.shouldInterceptRequest(view, request)
                        }
                    }
                    loadUrl(currentUrl)
                }
            },
            update = { webView ->
                if (webView.url != currentUrl) {
                    webView.loadUrl(currentUrl)
                }
            }
        )

        // Bottom-Thumb Navigation Zone (84% viewport reach in 1 thumb)
        Surface(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            shape = RoundedCornerShape(if (isCompactPill) 24.dp else 16.dp),
            tonalElevation = 6.dp
        ) {
            if (isCompactPill) {
                Row(
                    modifier = Modifier.height(36.dp).padding(horizontal = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(text = currentUrl, maxLines = 1, style = MaterialTheme.typography.labelMedium)
                    TextButton(onClick = { isCompactPill = false }) { Text("Mở rộng") }
                }
            } else {
                Row(
                    modifier = Modifier.padding(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedTextField(
                        value = omniboxText,
                        onValueChange = { omniboxText = it },
                        singleLine = true,
                        label = { Text("URL / Lệnh AI") },
                        modifier = Modifier.weight(1f)
                    )
                    Button(onClick = {
                        val intent = AndroidOmniboxClassifier.classify(omniboxText)
                        currentUrl = AndroidShieldFilter.stripTrackingParams(intent.normalizedTarget)
                    }) {
                        Text("Đi")
                    }
                    FilledTonalButton(onClick = { copilotSnap = AndroidCopilotSnap.HALF_55 }) {
                        Text("AI ($blockedCount)")
                    }
                }
            }
        }

        // Glance Preview Modal Sheet
        AnimatedVisibility(visible = glanceUrl != null, modifier = Modifier.align(Alignment.Center)) {
            Card(modifier = Modifier.fillMaxWidth(0.92f).fillMaxHeight(0.65f)) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("Glance Preview", style = MaterialTheme.typography.titleMedium)
                    Text(glanceUrl ?: "", style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.weight(1f))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = {
                            glanceUrl?.let { currentUrl = it }
                            glanceUrl = null
                        }) { Text("Mở thành Tab chính") }
                        OutlinedButton(onClick = { glanceUrl = null }) { Text("Đóng Glance") }
                    }
                }
            }
        }

        // 3-Snap Copilot Bottom Sheet
        if (copilotSnap != AndroidCopilotSnap.NONE) {
            ModalBottomSheet(onDismissRequest = { copilotSnap = AndroidCopilotSnap.NONE }) {
                Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Velox Copilot ($activeSpaceId)", style = MaterialTheme.typography.titleMedium)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { onAskAi("Tóm tắt 3 ý chính", currentUrl) }) { Text("Tóm tắt 3 ý") }
                        OutlinedButton(onClick = { copilotSnap = AndroidCopilotSnap.EXPANDED_92 }) { Text("Mở rộng 92%") }
                    }
                }
            }
        }
    }
}
