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
import android.view.MotionEvent;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/** promptai.in in a full-screen view, plus a one-tap "Add widget" bar. */
public class MainActivity extends Activity {
    private static final String START = "https://promptai.in/?utm_source=android_app";
    private WebView web;
    private LinearLayout bar;
    private ProgressBar spinner;
    private String failedUrl;
    private boolean offline;
    private LinearLayout root;
    private Object backCallback;      // Android 13+ back callback, held only while the page can go back
    private boolean backRegistered;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        recordCrashes();
        if (showLastCrash()) return;

        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        // the phone's top and bottom bars take the page's own colour, so no coloured band shows
        root.setBackgroundColor(getColor(R.color.page_bg));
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

            @Override
            public void onPageFinished(WebView view, String url) {
                stopSpinner();
                updateBack();
                if (!offline) followPageColour();
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                if (!offline) followPageColour();  // as soon as the page shows, not after every photo
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                updateBack();
            }

            /** If the page's renderer dies, start a fresh view instead of letting Android close the app. */
            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                saveCrash("Page renderer stopped (" + (detail.didCrash() ? "crash" : "out of memory") + ")");
                recreate();
                return true;
            }

            /** No internet: our own "You're offline" screen instead of Android's error page. */
            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (!req.isForMainFrame()) return;
                Uri u = req.getUrl();
                if (isOurs(u)) failedUrl = u.toString();
                showOffline();
            }
        });

        // the page, with a small refresh circle that drops in when you pull down at the top
        FrameLayout frame = new FrameLayout(this);
        frame.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        spinner = new ProgressBar(this);
        spinner.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(getColor(R.color.w_teal)));
        android.graphics.drawable.GradientDrawable dot = new android.graphics.drawable.GradientDrawable();
        dot.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        dot.setColor(getColor(R.color.w_bg));
        dot.setStroke(dp(1), getColor(R.color.w_border));
        spinner.setBackground(dot);
        spinner.setPadding(dp(8), dp(8), dp(8), dp(8));
        spinner.setElevation(dp(4));
        spinner.setVisibility(View.GONE);
        FrameLayout.LayoutParams sp = new FrameLayout.LayoutParams(dp(44), dp(44),
                Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        frame.addView(spinner, sp);
        setUpPullToRefresh();
        root.addView(frame, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        setContentView(root);
        updateBack();
        // bar colours only after the screen exists: before setContentView the window has no
        // decor view yet, and on Android 16 asking for its insets controller then crashed the app
        styleSystemBars();

        if (state != null) web.restoreState(state);
        else web.loadUrl(startUrl(getIntent()));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (web != null && intent.getData() != null) web.loadUrl(startUrl(intent));
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (bar != null) bar.setVisibility(showBar() ? View.VISIBLE : View.GONE);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    // ── Pull to refresh ──────────────────────────────────────────
    // Only a mostly-downward pull that starts where nothing on the page is scrolled down
    // counts, so the left and right card swipes and normal scrolling work as before.
    // The page still gets every touch; this only watches.

    private float downX, downY, pull;
    private boolean atTop, pulling;

    private void setUpPullToRefresh() {
        final float density = getResources().getDisplayMetrics().density;
        final int trigger = dp(80);
        web.setOnTouchListener((v, e) -> {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = e.getX(); downY = e.getY(); pull = 0; pulling = false;
                    atTop = web.getScrollY() == 0;
                    if (atTop && !offline) {
                        // ask the page whether the spot under the finger is scrolled down
                        String js = "(function(x,y){var e=document.elementFromPoint(x,y);"
                                + "while(e&&e!==document.documentElement){if(e.scrollTop>0)return false;e=e.parentElement;}"
                                + "var r=document.scrollingElement||document.documentElement;return !r||r.scrollTop<=0;})("
                                + Math.round(downX / density) + "," + Math.round(downY / density) + ")";
                        web.evaluateJavascript(js, r -> { if (!"true".equals(r)) atTop = false; });
                    }
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (!atTop || spinnerBusy()) break;
                    float dy = e.getY() - downY, dx = Math.abs(e.getX() - downX);
                    if (!pulling && dy > dp(12) && dy > dx * 1.5f) pulling = true;
                    if (pulling) {
                        pull = Math.max(0, dy);
                        showPull(Math.min(1f, pull / trigger));
                    }
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    if (pulling) {
                        if (e.getActionMasked() == MotionEvent.ACTION_UP && pull >= trigger) refresh();
                        else hidePull();
                    }
                    pulling = false;
                    break;
            }
            return false;
        });
    }

    private boolean refreshing;

    private boolean spinnerBusy() { return refreshing; }

    private void showPull(float f) {
        spinner.setVisibility(View.VISIBLE);
        spinner.setAlpha(0.3f + 0.7f * f);
        spinner.setRotation(f * 270f);
        spinner.setTranslationY(-dp(44) + f * dp(60));
    }

    private void hidePull() {
        spinner.animate().translationY(-dp(44)).alpha(0f).setDuration(150)
                .withEndAction(() -> { if (!refreshing) spinner.setVisibility(View.GONE); }).start();
    }

    private void refresh() {
        refreshing = true;
        spinner.setVisibility(View.VISIBLE);
        spinner.animate().translationY(dp(16)).alpha(1f).rotation(0f).setDuration(120).start();
        reloadPage();
        // never spin for ever if the page is slow to say it has finished
        spinner.postDelayed(this::stopSpinner, 15000);
    }

    private void stopSpinner() {
        if (!refreshing) return;
        refreshing = false;
        hidePull();
    }

    private void reloadPage() {
        if (offline) {
            offline = false;
            web.loadUrl(failedUrl != null ? failedUrl : START);
        } else {
            web.reload();
        }
    }

    // ── Offline screen ───────────────────────────────────────────

    private void showOffline() {
        offline = true;
        String html = "<!DOCTYPE html><html><head><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width, initial-scale=1'>"
                + "<style>"
                + ":root{--bg:#F7F5F1;--ink:#1C1917;--muted:#57534E;--teal:#0F766E}"
                + "@media (prefers-color-scheme:dark){:root{--bg:#141517;--ink:#E8EAED;--muted:#A8A29E;--teal:#5EEAD4}}"
                + "html,body{height:100%;margin:0}"
                + "body{background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,Roboto,sans-serif;"
                + "display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;box-sizing:border-box}"
                + ".brand{font-weight:800;font-size:20px;letter-spacing:-.2px;margin-bottom:28px}"
                + ".brand span{color:var(--teal)}"
                + ".ico{font-size:44px;margin-bottom:12px}"
                + "h1{font-size:22px;margin:0 0 8px}"
                + "p{color:var(--muted);font-size:16px;line-height:1.5;margin:0 0 24px}"
                + "button{background:#0F766E;color:#fff;border:0;border-radius:999px;font-size:16px;font-weight:700;"
                + "padding:14px 32px;min-width:200px}"
                + "</style></head><body><div>"
                + "<div class='brand'>Prompt<span>AI</span></div>"
                + "<div class='ico'>📡</div>"
                + "<h1>" + getString(R.string.offline_title) + "</h1>"
                + "<p>" + getString(R.string.offline_body) + "</p>"
                + "<button onclick='PromptAIApp.retry()'>" + getString(R.string.try_again) + "</button>"
                + "</div></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    // ── Back button ──────────────────────────────────────────────
    // Android 12L and older call onBackPressed. From Android 13 the manifest opts in to
    // the newer back callback, and on Android 16 onBackPressed is never called, so Back
    // closed the app. The callback is held only while the page has somewhere to go back
    // to (a previous page, or an open summary, More or saved list); otherwise Android
    // does its own Back, with its own animation, and leaves the app.

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    private void updateBack() {
        if (Build.VERSION.SDK_INT < 33 || web == null) return;
        try {
            boolean want = web.canGoBack();
            if (want == backRegistered) return;
            android.window.OnBackInvokedDispatcher d = getOnBackInvokedDispatcher();
            if (backCallback == null) {
                backCallback = (android.window.OnBackInvokedCallback) () -> {
                    if (web != null && web.canGoBack()) web.goBack();
                    else { updateBack(); moveTaskToBack(true); }
                };
            }
            android.window.OnBackInvokedCallback cb = (android.window.OnBackInvokedCallback) backCallback;
            if (want) d.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
            else d.unregisterOnBackInvokedCallback(cb);
            backRegistered = want;
        } catch (RuntimeException e) {
            // never let the back button stop the app from opening
            android.util.Log.w("PromptAI", "Back callback skipped", e);
        }
    }

    // ── Bar colours follow the page ──────────────────────────────
    // The site picks its own theme (light by default, whatever the phone's dark mode),
    // and keeps <meta name="theme-color"> set to its background. The phone's top and
    // bottom bars take that colour, so no dark band shows around a light page.

    private static final String WATCH_COLOUR = "(function(){if(window.__paiBars)return;window.__paiBars=1;"
            + "function send(){var m=document.querySelector('meta[name=\"theme-color\"]');"
            + "if(m&&window.PromptAIApp&&PromptAIApp.bars)PromptAIApp.bars(m.getAttribute('content')||'');}"
            + "send();try{new MutationObserver(send).observe(document.head,"
            + "{subtree:true,childList:true,attributes:true,attributeFilter:['content']});}catch(e){}})();";

    private void followPageColour() {
        try { web.evaluateJavascript(WATCH_COLOUR, null); } catch (RuntimeException ignored) { }
    }

    /** Sets the bars, the space around the page and the page's own backing to one colour. */
    @SuppressWarnings("deprecation")
    private void applyPageColour(int bg) {
        try {
            if (root != null) root.setBackgroundColor(bg);
            if (web != null) web.setBackgroundColor(bg);
            getWindow().setStatusBarColor(bg);
            getWindow().setNavigationBarColor(bg);
            double lum = (0.299 * Color.red(bg) + 0.587 * Color.green(bg) + 0.114 * Color.blue(bg)) / 255.0;
            boolean light = lum > 0.5;
            if (Build.VERSION.SDK_INT >= 30) {
                android.view.WindowInsetsController c = getWindow().getInsetsController();
                if (c != null) {
                    int both = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    c.setSystemBarsAppearance(light ? both : 0, both);
                }
            } else {
                View d = getWindow().getDecorView();
                int f = d.getSystemUiVisibility();
                if (light) f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                else f &= ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
                d.setSystemUiVisibility(f);
            }
        } catch (RuntimeException e) {
            android.util.Log.w("PromptAI", "Page colour skipped", e);
        }
    }

    /** Bars in the page colour, with dark icons in light mode and light icons in dark mode. */
    @SuppressWarnings("deprecation")
    private void styleSystemBars() {
        try {
            styleSystemBarsNow();
        } catch (RuntimeException e) {
            // bar colours are cosmetic: never let them stop the app from opening
            android.util.Log.w("PromptAI", "Bar colours skipped", e);
        }
    }

    @SuppressWarnings("deprecation")
    private void styleSystemBarsNow() {
        getWindow().getDecorView(); // makes sure the window's decor view exists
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
        /** The page's background colour (#rrggbb), so the phone's bars match it. */
        @android.webkit.JavascriptInterface
        public void bars(String colour) {
            if (colour == null || !colour.trim().matches("#[0-9a-fA-F]{6}")) return;
            final int c;
            try { c = Color.parseColor(colour.trim()); } catch (IllegalArgumentException e) { return; }
            runOnUiThread(() -> { if (!offline) applyPageColour(c); });
        }

        /** The offline screen's Try again button: loads the page that failed, nothing else. */
        @android.webkit.JavascriptInterface
        public void retry() {
            runOnUiThread(() -> { if (offline) reloadPage(); });
        }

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

    // ── Crash note ───────────────────────────────────────────────
    // If the app stops on its own, the reason is kept and shown once on the next
    // open, so it can be read out and fixed (app 0.5 closed on start, Dec 2026).

    private void recordCrashes() {
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try {
                java.io.StringWriter sw = new java.io.StringWriter();
                e.printStackTrace(new java.io.PrintWriter(sw));
                String trace = sw.toString();
                saveCrash(trace.length() > 1500 ? trace.substring(0, 1500) : trace);
            } catch (Throwable ignored) { }
            if (prev != null) prev.uncaughtException(t, e);
        });
    }

    /** After the app closed on its own: a plain screen with the reason, before anything else loads. */
    private boolean showLastCrash() {
        final String last;
        try { last = prefs().getString("last_crash", null); } catch (Throwable e) { return false; }
        if (last == null) return false;
        prefs().edit().remove("last_crash").apply();
        final String report = "PromptAI app " + BuildConfigInfo.VERSION + ", Android " + Build.VERSION.RELEASE
                + " (" + Build.MANUFACTURER + " " + Build.MODEL + ")\n\n" + last;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(48), dp(20), dp(24));
        box.setBackgroundColor(Color.WHITE);
        TextView h = new TextView(this);
        h.setText("PromptAI closed last time");
        h.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        h.setTypeface(Typeface.DEFAULT_BOLD);
        h.setTextColor(Color.BLACK);
        box.addView(h);
        TextView t = new TextView(this);
        t.setText("Please send this to PromptAI with the Share button, then tap Open PromptAI.\n\n" + report);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        t.setTextColor(Color.DKGRAY);
        t.setTextIsSelectable(true);
        android.widget.ScrollView sc = new android.widget.ScrollView(this);
        sc.addView(t);
        box.addView(sc, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        Button share = new Button(this);
        share.setText("Share");
        share.setOnClickListener(v -> {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_TEXT, report);
            try { startActivity(Intent.createChooser(send, "Share")); } catch (ActivityNotFoundException ignored) { }
        });
        box.addView(share);
        Button go = new Button(this);
        go.setText("Open PromptAI");
        go.setOnClickListener(v -> recreate());
        box.addView(go);
        setContentView(box);
        return true;
    }

    private void saveCrash(String text) {
        try { prefs().edit().putString("last_crash", text).commit(); } catch (Throwable ignored) { }
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
