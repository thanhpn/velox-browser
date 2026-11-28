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
import com.velox.browser.core.OmniboxIntentKind
import java.io.ByteArrayInputStream
import java.net.URLEncoder

/** Strict closed 4.dp token grid for Material 3 Compose parity. */
private object VeloxDimens {
    val sp4 = 4.dp
    val sp8 = 8.dp
    val sp12 = 12.dp
    val sp16 = 16.dp
    val sp32 = 32.dp
    val radiusMd = 12.dp
    val radiusXl = 24.dp
}

enum class AndroidCopilotSnap { NONE, PEEK_30, HALF_55, EXPANDED_92 }
enum class AndroidLoadState { READY, LOADING, ERROR }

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
    var loadState by remember { mutableStateOf(AndroidLoadState.LOADING) }
    var containerError by remember { mutableStateOf<String?>(null) }
    var busyAi by remember { mutableStateOf(false) }

    Box(modifier = Modifier.fillMaxSize()) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { context ->
                WebView(context).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true

                    setOnScrollChangeListener { _, _, scrollY, _, oldScrollY ->
                        if (scrollY - oldScrollY > 24) isCompactPill = true
                        else if (scrollY - oldScrollY < -12) isCompactPill = false
                    }

                    webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView?, url: String?) {
                            loadState = AndroidLoadState.READY
                        }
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
                if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                    try {
                        val profile = ProfileStore.getInstance().getOrCreateProfile("space_$activeSpaceId")
                        WebViewCompat.setProfile(webView, profile.name)
                        containerError = null
                    } catch (err: Exception) {
                        containerError = "Không thể chuyển container Space ($activeSpaceId): ${err.message}"
                    }
                }
                if (webView.url != currentUrl) {
                    loadState = AndroidLoadState.LOADING
                    webView.loadUrl(currentUrl)
                }
            }
        )

        if (loadState == AndroidLoadState.LOADING) {
            LinearProgressIndicator(modifier = Modifier.fillMaxWidth().align(Alignment.TopCenter))
        }

        containerError?.let { err ->
            Surface(
                modifier = Modifier.align(Alignment.TopCenter).padding(VeloxDimens.sp12),
                color = MaterialTheme.colorScheme.errorContainer,
                shape = RoundedCornerShape(VeloxDimens.radiusMd)
            ) {
                Text(text = err, modifier = Modifier.padding(VeloxDimens.sp12))
            }
        }

        // Bottom 1-Thumb Bar (strict 4dp grid tokens)
        Surface(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .padding(horizontal = VeloxDimens.sp12, vertical = VeloxDimens.sp8),
            shape = RoundedCornerShape(if (isCompactPill) VeloxDimens.radiusXl else VeloxDimens.radiusMd),
            tonalElevation = VeloxDimens.sp4
        ) {
            if (isCompactPill) {
                Row(
                    modifier = Modifier.height(VeloxDimens.sp32).padding(horizontal = VeloxDimens.sp12),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(text = currentUrl, maxLines = 1, style = MaterialTheme.typography.labelMedium)
                    TextButton(onClick = { isCompactPill = false }) { Text("Mở rộng") }
                }
            } else {
                Row(
                    modifier = Modifier.padding(VeloxDimens.sp8),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(VeloxDimens.sp8)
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
                        when (intent.intent) {
                            OmniboxIntentKind.URL -> {
                                currentUrl = AndroidShieldFilter.stripTrackingParams(intent.normalizedTarget)
                            }
                            OmniboxIntentKind.SEARCH -> {
                                val q = URLEncoder.encode(intent.normalizedTarget, "UTF-8")
                                currentUrl = "https://duckduckgo.com/?q=$q"
                            }
                            OmniboxIntentKind.AI_ANSWER, OmniboxIntentKind.CROSS_TAB_AI -> {
                                copilotSnap = AndroidCopilotSnap.HALF_55
                                onAskAi(intent.normalizedTarget, currentUrl)
                            }
                            OmniboxIntentKind.COMMAND -> {
                                copilotSnap = AndroidCopilotSnap.PEEK_30
                            }
                        }
                    }) {
                        Text("Đi")
                    }
                    FilledTonalButton(onClick = { copilotSnap = AndroidCopilotSnap.HALF_55 }) {
                        Text("AI ($blockedCount)")
                    }
                }
            }
        }

        AnimatedVisibility(visible = glanceUrl != null, modifier = Modifier.align(Alignment.Center)) {
            Card(modifier = Modifier.fillMaxWidth(0.92f).fillMaxHeight(0.65f)) {
                Column(modifier = Modifier.padding(VeloxDimens.sp16)) {
                    Text("Glance Preview", style = MaterialTheme.typography.titleMedium)
                    Text(glanceUrl ?: "", style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.weight(1f))
                    Row(horizontalArrangement = Arrangement.spacedBy(VeloxDimens.sp8)) {
                        Button(onClick = {
                            glanceUrl?.let { currentUrl = it }
                            glanceUrl = null
                        }) { Text("Mở thành Tab chính") }
                        OutlinedButton(onClick = { glanceUrl = null }) { Text("Đóng Glance") }
                    }
                }
            }
        }

        if (copilotSnap != AndroidCopilotSnap.NONE) {
            ModalBottomSheet(onDismissRequest = { copilotSnap = AndroidCopilotSnap.NONE }) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(VeloxDimens.sp16),
                    verticalArrangement = Arrangement.spacedBy(VeloxDimens.sp12)
                ) {
                    Text("Velox Copilot ($activeSpaceId)", style = MaterialTheme.typography.titleMedium)
                    Row(horizontalArrangement = Arrangement.spacedBy(VeloxDimens.sp8)) {
                        Button(
                            enabled = !busyAi,
                            onClick = {
                                busyAi = true
                                onAskAi("Tóm tắt 3 ý chính", currentUrl)
                                busyAi = false
                            }
                        ) { Text("Tóm tắt 3 ý") }
                        OutlinedButton(onClick = { copilotSnap = AndroidCopilotSnap.EXPANDED_92 }) {
                            Text("Mở rộng 92%")
                        }
                    }
                }
            }
        }
    }
}
