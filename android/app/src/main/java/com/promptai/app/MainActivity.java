package com.promptai.app;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/** promptai.in in a full-screen view, plus a one-tap "Add widget" bar. */
public class MainActivity extends Activity {
    private static final String START = "https://promptai.in/?utm_source=android_app";
    private WebView web;
    private LinearLayout bar;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        // the phone's top and bottom bars take the page's own colour, so no coloured band shows
        root.setBackgroundColor(getColor(R.color.page_bg));
        styleSystemBars();
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int l, t, r, b;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets s = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                l = s.left; t = s.top; r = s.right; b = s.bottom;
            } else {
                l = insets.getSystemWindowInsetLeft();
                t = insets.getSystemWindowInsetTop();
                r = insets.getSystemWindowInsetRight();
                b = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, b);
            // the room is taken here, so the page must not add it again
            return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED : insets.consumeSystemWindowInsets();
        });

        bar = buildWidgetBar();
        root.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.page_bg));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " PromptAIAndroid/" + BuildConfigInfo.VERSION);
        // the page's Share buttons open the phone's own share sheet (a web view has none)
        web.addJavascriptInterface(new ShareBridge(), "PromptAIApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (isOurs(u)) return false;
                openOutside(u);
                return true;
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        setContentView(root);

        if (state != null) web.restoreState(state);
        else web.loadUrl(startUrl(getIntent()));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent.getData() != null) web.loadUrl(startUrl(intent));
    }

    @Override
    protected void onResume() {
        super.onResume();
        bar.setVisibility(showBar() ? View.VISIBLE : View.GONE);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    /** Bars in the page colour, with dark icons in light mode and light icons in dark mode. */
    @SuppressWarnings("deprecation")
    private void styleSystemBars() {
        int bg = getColor(R.color.page_bg);
        boolean night = (getResources().getConfiguration().uiMode
                & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(bg);
        if (Build.VERSION.SDK_INT >= 30) {
            android.view.WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                int both = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(night ? 0 : both, both);
            }
        } else {
            View d = getWindow().getDecorView();
            int f = d.getSystemUiVisibility();
            if (night) f &= ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            else f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            d.setSystemUiVisibility(f);
        }
    }

    private String startUrl(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        return data != null && isOurs(data) ? data.toString() : START;
    }

    static boolean isOurs(Uri u) {
        String host = u.getHost();
        return "https".equals(u.getScheme()) && host != null
                && (host.equals("promptai.in") || host.equals("www.promptai.in"));
    }

    private void openOutside(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException ignored) { }
    }

    /** Lets promptai.in pages open the share sheet. Shares text only, never opens anything. */
    private final class ShareBridge {
        @android.webkit.JavascriptInterface
        public void share(String title, String url) {
            if (url == null || !url.startsWith("https://")) return;
            String t = title == null ? "" : title.trim();
            if (t.length() > 300) t = t.substring(0, 300);
            final String text = t.isEmpty() ? url : t + "\n" + url;
            final String subject = t;
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                if (!subject.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, subject);
                send.putExtra(Intent.EXTRA_TEXT, text);
                try {
                    startActivity(Intent.createChooser(send, getString(R.string.share)));
                } catch (ActivityNotFoundException ignored) { }
            });
        }
    }

    // ── "Add widget" bar ─────────────────────────────────────────

    private SharedPreferences prefs() {
        return getSharedPreferences("app", MODE_PRIVATE);
    }

    private boolean showBar() {
        if (prefs().getBoolean("bar_closed", false)) return false;
        int[] ids = AppWidgetManager.getInstance(this)
                .getAppWidgetIds(new ComponentName(this, BriefWidget.class));
        return ids == null || ids.length == 0;
    }

    private LinearLayout buildWidgetBar() {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackgroundColor(getColor(R.color.teal));
        int pad = dp(10);
        row.setPadding(dp(14), pad, dp(4), pad);

        TextView text = new TextView(this);
        text.setText(R.string.add_widget_text);
        text.setTextColor(Color.WHITE);
        text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        row.addView(text, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button add = new Button(this);
        add.setText(R.string.add_widget_btn);
        add.setAllCaps(false);
        add.setTypeface(Typeface.DEFAULT_BOLD);
        add.setTextColor(getColor(R.color.teal));
        add.setBackgroundColor(Color.WHITE);
        add.setOnClickListener(v -> pinWidget());
        row.addView(add, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)));

        TextView close = new TextView(this);
        close.setText("✕");
        close.setContentDescription(getString(R.string.dismiss));
        close.setTextColor(Color.WHITE);
        close.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        close.setGravity(Gravity.CENTER);
        close.setOnClickListener(v -> {
            prefs().edit().putBoolean("bar_closed", true).apply();
            bar.setVisibility(View.GONE);
        });
        row.addView(close, new LinearLayout.LayoutParams(dp(44), dp(44)));
        return row;
    }

    private void pinWidget() {
        AppWidgetManager mgr = AppWidgetManager.getInstance(this);
        boolean asked = false;
        if (mgr.isRequestPinAppWidgetSupported()) {
            asked = mgr.requestPinAppWidget(new ComponentName(this, BriefWidget.class), null, null);
        }
        if (!asked) Toast.makeText(this, R.string.pin_manual, Toast.LENGTH_LONG).show();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
