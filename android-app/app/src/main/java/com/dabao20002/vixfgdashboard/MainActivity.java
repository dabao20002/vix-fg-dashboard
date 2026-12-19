package com.dabao20002.vixfgdashboard;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.PrintWriter;
import java.io.StringWriter;

public class MainActivity extends Activity {

    private static final String TAG = "VixFgDashboard";
    private static final String DASHBOARD_URL = "https://dabao20002.github.io/vix-fg-dashboard/";
    private static final String ALLOWED_HOST = "dabao20002.github.io";
    private static final int BG_COLOR = Color.parseColor("#0b1120");

    private WebView webView;
    private ProgressBar progressBar;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        try {
            setContentView(R.layout.activity_main);

            View root = findViewById(R.id.rootContainer);
            webView = findViewById(R.id.dashboardWebView);
            progressBar = findViewById(R.id.loadProgress);

            if (root != null) {
                root.post(this::configureSystemBarsSafely);
            }

            webView.setBackgroundColor(BG_COLOR);

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setLoadWithOverviewMode(true);
            settings.setUseWideViewPort(true);
            settings.setSupportZoom(false);
            settings.setBuiltInZoomControls(false);
            settings.setDisplayZoomControls(false);
            settings.setCacheMode(WebSettings.LOAD_DEFAULT);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

            webView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onProgressChanged(WebView view, int newProgress) {
                    if (progressBar == null) return;
                    if (newProgress >= 100) {
                        progressBar.setVisibility(View.GONE);
                    } else {
                        progressBar.setVisibility(View.VISIBLE);
                        progressBar.setProgress(newProgress);
                    }
                }
            });

            webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    Uri uri = request != null ? request.getUrl() : null;
                    if (uri != null && ALLOWED_HOST.equalsIgnoreCase(uri.getHost())) {
                        return false;
                    }
                    if (uri != null) {
                        openInExternalBrowser(uri);
                    }
                    return true;
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request != null && request.isForMainFrame()) {
                        showOfflineFallback();
                    }
                }
            });

            if (savedInstanceState != null) {
                webView.restoreState(savedInstanceState);
            } else {
                webView.loadUrl(DASHBOARD_URL);
            }
        } catch (Throwable t) {
            Log.e(TAG, "Failed to initialize MainActivity", t);
            showDiagnosticScreen(t);
        }
    }

    private void configureSystemBarsSafely() {
        try {
            Window window = getWindow();
            if (window == null) return;
            window.setStatusBarColor(BG_COLOR);
            window.setNavigationBarColor(BG_COLOR);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowInsetsController controller = window.getInsetsController();
                if (controller != null) {
                    controller.setSystemBarsAppearance(
                            0,
                            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                    );
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "System bar styling skipped", t);
        }
    }

    private void openInExternalBrowser(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(intent);
        } catch (Throwable ignored) {
            // No external browser available
        }
    }

    private void showOfflineFallback() {
        if (webView == null) return;
        String html = "<!DOCTYPE html><html lang='zh-Hant'><head>"
                + "<meta charset='UTF-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "<style>"
                + "body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;"
                + "justify-content:center;background:#0b1120;color:#f1f5f9;"
                + "font-family:sans-serif;text-align:center;padding:24px;box-sizing:border-box;}"
                + "h2{margin:0 0 10px;font-size:20px;}"
                + "p{margin:0 0 22px;color:#94a3b8;font-size:14px;line-height:1.5;}"
                + "button{background:#0ea5e9;color:#fff;border:none;border-radius:12px;"
                + "padding:12px 26px;font-size:15px;font-weight:700;}"
                + "</style></head><body>"
                + "<h2>無法連線至儀表板</h2>"
                + "<p>請確認手機網路連線正常後，點擊下方按鈕重新載入。</p>"
                + "<button onclick=\"location.href='" + DASHBOARD_URL + "'\">重新連線</button>"
                + "</body></html>";
        webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    private void showDiagnosticScreen(Throwable t) {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG_COLOR);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(40, 64, 40, 64);

        TextView title = new TextView(this);
        title.setText("啟動發生錯誤（診斷資訊）");
        title.setTextColor(Color.parseColor("#f87171"));
        title.setTextSize(18f);
        box.addView(title);

        Button openBtn = new Button(this);
        openBtn.setText("改用手機瀏覽器開啟儀表板");
        openBtn.setOnClickListener(v -> openInExternalBrowser(Uri.parse(DASHBOARD_URL)));
        box.addView(openBtn);

        StringWriter sw = new StringWriter();
        t.printStackTrace(new PrintWriter(sw));
        TextView detail = new TextView(this);
        detail.setText("Android API: " + Build.VERSION.SDK_INT + "\n" + sw.toString());
        detail.setTextColor(Color.parseColor("#cbd5e1"));
        detail.setTextSize(12f);
        detail.setTextIsSelectable(true);
        detail.setPadding(0, 24, 0, 0);
        box.addView(detail);

        scroll.addView(box);
        setContentView(scroll);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
