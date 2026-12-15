package com.promptai.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.StyleSpan;
import android.view.View;
import android.widget.RemoteViews;

/**
 * The "Today in AI" home-screen widget (app 0.5.6): the lead story with its photo,
 * plain headline and "Why it matters", then three more headlines with a small
 * source and time, in the same order as the swipe cards. A tap on a story opens
 * that story's card in the app; "More stories" opens the cards.
 *
 * Nothing scrolls (the old scrolling list could open part-way down, with its
 * first row cut off). Instead the widget works out from its size how much fits:
 * a wide photo when it is tall, a small photo beside the headline otherwise, and
 * fewer lines or headlines when it is small.
 */
public class BriefWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "com.promptai.app.action.REFRESH";
    private static final String UTM = "android_widget";

    private static final int[] ROW = { R.id.row1, R.id.row2, R.id.row3 };
    private static final int[] ROW_TITLE = { R.id.row1_title, R.id.row2_title, R.id.row3_title };
    private static final int[] ROW_META = { R.id.row1_meta, R.id.row2_meta, R.id.row3_meta };
    private static final int[] DIV = { R.id.div1, R.id.div2, R.id.div3 };

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        refresh(ctx);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle options) {
        // resized: lay the same stories out again for the new size, no download
        Context app = ctx.getApplicationContext();
        render(app, Brief.load(app), State.OK);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (ACTION_REFRESH.equals(intent.getAction())) refresh(ctx);
    }

    /** Shows what the phone already has, then downloads the latest brief in the background. */
    private void refresh(Context ctx) {
        final Context app = ctx.getApplicationContext();
        final PendingResult pending = goAsync();
        render(app, Brief.load(app), State.UPDATING);
        new Thread(() -> {
            try {
                String json = Brief.download();
                Brief fresh = Brief.parse(json);
                if (fresh != null) {
                    Brief.save(app, json);
                    Brief.savePhoto(app, fresh);
                    render(app, fresh, State.OK);
                } else {
                    render(app, Brief.load(app), State.OFFLINE);
                }
            } catch (Throwable t) {
                render(app, Brief.load(app), State.OFFLINE);
            } finally {
                pending.finish();
            }
        }, "promptai-widget").start();
    }

    enum State { OK, UPDATING, OFFLINE }

    /** What fits in one widget: worked out from its size. */
    static final class Fit {
        boolean big;            // wide photo on top
        int titleLines = 3;     // lead headline
        int whyLines = 2;       // 0 hides "Why it matters"
        int rows = 3;           // more headlines
        int rowLines = 2;
        boolean more = true;    // "More stories" link
    }

    /** Draws every PromptAI widget on the home screen. */
    static void render(Context app, Brief b, State state) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(app);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(app, BriefWidget.class));
        if (ids == null || ids.length == 0) return;
        Bitmap photo = Brief.loadPhoto(app, b);
        long now = System.currentTimeMillis();

        for (int id : ids) {
            Bundle o = mgr.getAppWidgetOptions(id);
            int wDp = o == null ? 0 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
            int hDp = o == null ? 0 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
            if (wDp <= 0) wDp = 320;
            if (hDp <= 0) hDp = 340;
            boolean hasPic = b != null && b.lead != null && (photo != null || !b.lead.topic.isEmpty());
            Fit fit = fit(app, b, wDp, hDp, hasPic);

            RemoteViews v = new RemoteViews(app.getPackageName(),
                    fit.big ? R.layout.widget_big : R.layout.widget_small);
            v.setTextViewText(R.id.updated, headerLine(app, b, state));

            if (b == null || b.lead == null) {
                v.setTextViewText(R.id.lead_title, app.getString(
                        state == State.OFFLINE ? R.string.no_stories : R.string.loading));
                v.setViewVisibility(R.id.lead_why, View.GONE);
                v.setViewVisibility(R.id.lead_pic, View.GONE);
                for (int i = 0; i < ROW.length; i++) {
                    v.setViewVisibility(ROW[i], View.GONE);
                    v.setViewVisibility(DIV[i], View.GONE);
                }
                v.setOnClickPendingIntent(R.id.lead, openApp(app, Brief.SITE, id, 0));
            } else {
                Brief.Story lead = b.lead;
                v.setTextViewText(R.id.lead_title, lead.title);
                v.setInt(R.id.lead_title, "setMaxLines", fit.titleLines);
                if (fit.whyLines > 0 && !lead.why.isEmpty()) {
                    v.setViewVisibility(R.id.lead_why, View.VISIBLE);
                    v.setTextViewText(R.id.lead_why, why(app, lead.why));
                    v.setInt(R.id.lead_why, "setMaxLines", fit.whyLines);
                } else {
                    v.setViewVisibility(R.id.lead_why, View.GONE);
                }
                if (photo != null) {
                    v.setViewVisibility(R.id.lead_pic, View.VISIBLE);
                    v.setViewVisibility(R.id.lead_photo, View.VISIBLE);
                    v.setViewVisibility(R.id.lead_topic, View.GONE);
                    v.setImageViewBitmap(R.id.lead_photo, photo);
                } else if (!lead.topic.isEmpty()) {
                    // no photo: a teal tile with the story's topic, like the cards
                    v.setViewVisibility(R.id.lead_pic, View.VISIBLE);
                    v.setViewVisibility(R.id.lead_photo, View.GONE);
                    v.setViewVisibility(R.id.lead_topic, View.VISIBLE);
                    v.setTextViewText(R.id.lead_topic, lead.topic);
                } else {
                    v.setViewVisibility(R.id.lead_pic, View.GONE);
                }
                v.setOnClickPendingIntent(R.id.lead, openApp(app, lead.link, id, 0));

                for (int i = 0; i < ROW.length; i++) {
                    boolean on = i < fit.rows && i < b.stories.size();
                    v.setViewVisibility(ROW[i], on ? View.VISIBLE : View.GONE);
                    v.setViewVisibility(DIV[i], on ? View.VISIBLE : View.GONE);
                    if (!on) continue;
                    Brief.Story s = b.stories.get(i);
                    v.setTextViewText(ROW_TITLE[i], s.title);
                    v.setInt(ROW_TITLE[i], "setMaxLines", fit.rowLines);
                    v.setTextViewText(ROW_META[i], Brief.meta(app, s, now));
                    v.setOnClickPendingIntent(ROW[i], openApp(app, s.link, id, i + 1));
                }
            }

            v.setViewVisibility(R.id.more, fit.more ? View.VISIBLE : View.GONE);
            v.setOnClickPendingIntent(R.id.more, openApp(app, Brief.SITE, id, 5));
            v.setOnClickPendingIntent(R.id.header, openApp(app, Brief.SITE, id, 6));
            Intent again = new Intent(app, BriefWidget.class).setAction(ACTION_REFRESH);
            v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(app, 3, again,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

            mgr.updateAppWidget(id, v);
        }
    }

    private static String headerLine(Context app, Brief b, State state) {
        String date = b != null && !b.date.isEmpty() ? b.date : app.getString(R.string.app_name);
        String time = Brief.updatedLabel(app, b);
        if (state == State.UPDATING) return app.getString(R.string.updating_at, date);
        if (state == State.OFFLINE) return app.getString(R.string.offline_at, date);
        if (!time.isEmpty()) return app.getString(R.string.updated_at, date, time);
        return date;
    }

    /** "Why it matters: …" with the label in bold. */
    private static CharSequence why(Context app, String text) {
        String label = app.getString(R.string.why_prefix);
        SpannableStringBuilder sb = new SpannableStringBuilder(label).append(' ').append(text);
        sb.setSpan(new StyleSpan(Typeface.BOLD), 0, label.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return sb;
    }

    // ── fitting the stories to the widget's size ──────────────────────────────
    // Rough heights in dp from the text sizes in the layouts. They only need to
    // be close: each step down drops the least useful thing first.

    static Fit fit(Context app, Brief b, int wDp, int hDp, boolean hasPic) {
        float fs = app.getResources().getConfiguration().fontScale;
        if (fs <= 0) fs = 1f;
        Fit f = new Fit();
        if (b == null || b.lead == null) return f;
        int inner = wDp - 28;

        // tall enough for a wide photo of at least 120 dp?
        if (hasPic) {
            Fit big = new Fit();
            big.big = true;
            int rest = 20 + 36 + 10 + 9 + leadText(b, big, inner, fs) + rowsHeight(b, big, inner, fs);
            if (hDp - rest >= 120) return big;
        }

        int textW = inner - (hasPic ? 100 : 0);
        for (int step = 0; step < 9; step++) {
            switch (step) {
                case 1: f.whyLines = 1; break;
                case 2: f.titleLines = 2; break;
                case 3: f.more = false; break;
                case 4: f.rowLines = 1; break;
                case 5: f.rows = 2; break;
                case 6: f.whyLines = 0; break;
                case 7: f.rows = 1; break;
                case 8: f.rows = 0; break;
                default: break;
            }
            int lead = Math.max(hasPic ? 88 : 0, leadText(b, f, textW, fs));
            int total = 20 + 36 + 10 + lead + rowsHeight(b, f, inner, fs);
            if (total <= hDp) return f;
        }
        return f;
    }

    private static int lines(String text, int widthDp, float sp, float fs, int max) {
        if (max <= 0 || text == null || text.isEmpty()) return 0;
        float perLine = Math.max(8f, widthDp / (sp * 0.52f * fs));
        int n = (int) Math.ceil(text.length() / perLine);
        return Math.max(1, Math.min(max, n));
    }

    private static int lineH(float sp, float fs) { return Math.round(sp * 1.2f * fs) + 2; }

    private static int leadText(Brief b, Fit f, int widthDp, float fs) {
        float sp = f.big ? 16.5f : 16f;
        int h = lines(b.lead.title, widthDp, sp, fs, f.titleLines) * lineH(sp, fs);
        if (f.whyLines > 0 && !b.lead.why.isEmpty()) {
            String w = "Why it matters: " + b.lead.why;
            h += 5 + lines(w, widthDp, 12.5f, fs, f.whyLines) * lineH(12.5f, fs);
        }
        return h;
    }

    private static int rowsHeight(Brief b, Fit f, int widthDp, float fs) {
        int h = 8;
        int n = Math.min(f.rows, b.stories.size());
        for (int i = 0; i < n; i++) {
            h += 1 + 14 + lines(b.stories.get(i).title, widthDp, 14f, fs, f.rowLines) * lineH(14f, fs)
                    + 3 + lineH(11.5f, fs);
        }
        if (f.more) h += 11 + lineH(13f, fs);
        return h;
    }

    // ── taps ─────────────────────────────────────────────────────────────────

    /** Opens a promptai.in address in the app. Each widget and spot gets its own code. */
    private static PendingIntent openApp(Context app, String url, int widgetId, int spot) {
        Intent i = new Intent(app, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse(Brief.withUtm(url, UTM)))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int code = 100 + widgetId * 10 + spot;
        return PendingIntent.getActivity(app, code, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
