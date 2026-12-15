package com.promptai.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.Layout;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.text.style.StyleSpan;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import java.util.Locale;

/**
 * The "Today in AI" home-screen widget (app 0.5.7).
 *
 * One top story with its photo on top, then its source and time, our plain
 * headline and "Why it matters"; under it two more headlines, in the same order
 * as the swipe cards. A tap opens that story's card in the app.
 *
 * The widget measures the real text at the phone's own font and size, the way
 * Android will draw it, and gives the photo whatever room is left, so the widget
 * is always full at any size. When a size is too small for a good photo it first
 * drops "Why it matters", then shortens the headlines. With no photo the box
 * shows the story's topic on teal.
 */
public class BriefWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "com.promptai.app.action.REFRESH";
    private static final String UTM = "android_widget";
    static final int MAX_ROWS = 2;

    private static final int[] ROW = { R.id.row1, R.id.row2 };
    private static final int[] ROW_TITLE = { R.id.row1_title, R.id.row2_title };
    private static final int[] ROW_META = { R.id.row1_meta, R.id.row2_meta };
    // the thin line above each headline
    private static final int[] DIV = { R.id.div1, R.id.div2 };

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        refresh(ctx);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle options) {
        // resized: lay the same stories out again for the new size, no download
        Context app = ctx.getApplicationContext();
        render(app, Brief.load(app), false);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (ACTION_REFRESH.equals(intent.getAction())) refresh(ctx);
    }

    /**
     * Shows what the phone already has, then downloads the latest brief in the
     * background. There is no "updating…" line: if the phone stops the download
     * part-way, that line would stay forever (it did in 0.5.6).
     */
    private void refresh(Context ctx) {
        final Context app = ctx.getApplicationContext();
        final PendingResult pending = goAsync();
        render(app, Brief.load(app), false);
        new Thread(() -> {
            try {
                String json = Brief.download();
                Brief fresh = Brief.parse(json);
                if (fresh != null) {
                    Brief.save(app, json);
                    Brief.savePhoto(app, fresh);
                    render(app, fresh, false);
                } else {
                    render(app, Brief.load(app), true);
                }
            } catch (Throwable t) {
                try { render(app, Brief.load(app), true); } catch (Throwable ignored) { }
            } finally {
                pending.finish();
            }
        }, "promptai-widget").start();
    }

    /** What fits in one widget. */
    static final class Fit {
        int titleLines = 3, whyLines = 2, rowLines = 2, rows = 0;
        float photo;     // dp, the photo's height (the rest of the widget is text)
    }

    /** Draws every PromptAI widget on the home screen. */
    static void render(Context app, Brief b, boolean offline) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(app);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(app, BriefWidget.class));
        if (ids == null || ids.length == 0) return;
        Bitmap photo = Brief.loadPhoto(app, b);
        long now = System.currentTimeMillis();
        Measure m = new Measure(app);

        for (int id : ids) {
            Bundle o = mgr.getAppWidgetOptions(id);
            int wDp = o == null ? 0 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
            int hDp = o == null ? 0 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
            if (wDp <= 0) wDp = 320;
            if (hDp <= 0) hDp = 340;

            RemoteViews v = new RemoteViews(app.getPackageName(), R.layout.widget_main);
            v.setTextViewText(R.id.updated, headerLine(app, b, offline));
            v.setViewVisibility(R.id.lead_photo, View.GONE);

            if (b == null || b.lead == null) {
                v.setTextViewText(R.id.lead_title, app.getString(offline ? R.string.no_stories : R.string.loading));
                v.setTextViewText(R.id.lead_topic, app.getString(R.string.app_name).toUpperCase(Locale.getDefault()));
                v.setViewVisibility(R.id.lead_kicker, View.GONE);
                v.setViewVisibility(R.id.lead_why, View.GONE);
                for (int i = 0; i < ROW.length; i++) showRow(v, i, false);
                v.setOnClickPendingIntent(R.id.lead, openApp(app, Brief.SITE, id, 0));
            } else {
                Brief.Story lead = b.lead;
                Fit fit = fit(m, b, wDp, hDp);
                v.setViewVisibility(R.id.lead_kicker, View.VISIBLE);
                v.setTextViewText(R.id.lead_kicker, kicker(app, lead, now));
                v.setTextViewText(R.id.lead_title, lead.title);
                v.setInt(R.id.lead_title, "setMaxLines", fit.titleLines);
                if (fit.whyLines > 0 && !lead.why.isEmpty()) {
                    v.setViewVisibility(R.id.lead_why, View.VISIBLE);
                    v.setTextViewText(R.id.lead_why, why(app, lead.why));
                    v.setInt(R.id.lead_why, "setMaxLines", fit.whyLines);
                } else {
                    v.setViewVisibility(R.id.lead_why, View.GONE);
                }
                Bitmap tile = photo == null || fit.photo < 24 ? null
                        : tilePhoto(photo, m.px(wDp - 2 * PAD_X), m.px(fit.photo), m.px(14));
                if (tile != null) {
                    v.setViewVisibility(R.id.lead_photo, View.VISIBLE);
                    v.setImageViewBitmap(R.id.lead_photo, tile);
                    v.setTextViewText(R.id.lead_topic, "");
                } else {
                    // no photo: the box shows the story's topic on teal
                    String topic = lead.topic.isEmpty() ? app.getString(R.string.app_name) : lead.topic;
                    v.setTextViewText(R.id.lead_topic, fit.photo < 24 ? "" : topic.toUpperCase(Locale.getDefault()));
                }
                v.setOnClickPendingIntent(R.id.lead, openApp(app, lead.link, id, 0));

                for (int i = 0; i < ROW.length; i++) {
                    boolean on = i < fit.rows;
                    showRow(v, i, on);
                    if (!on) continue;
                    Brief.Story s = b.stories.get(i);
                    v.setTextViewText(ROW_TITLE[i], s.title);
                    v.setInt(ROW_TITLE[i], "setMaxLines", fit.rowLines);
                    v.setTextViewText(ROW_META[i], Brief.meta(app, s, now));
                    v.setOnClickPendingIntent(ROW[i], openApp(app, s.link, id, i + 1));
                }
            }

            v.setOnClickPendingIntent(R.id.header, openApp(app, Brief.SITE, id, 8));
            Intent again = new Intent(app, BriefWidget.class).setAction(ACTION_REFRESH);
            v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(app, 3, again,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

            mgr.updateAppWidget(id, v);
        }
    }

    private static void showRow(RemoteViews v, int i, boolean on) {
        v.setViewVisibility(ROW[i], on ? View.VISIBLE : View.GONE);
        v.setViewVisibility(DIV[i], on ? View.VISIBLE : View.GONE);
    }

    private static String headerLine(Context app, Brief b, boolean offline) {
        String date = b != null && !b.date.isEmpty() ? b.date : app.getString(R.string.app_name);
        if (offline) return app.getString(R.string.offline_at, date);
        String time = Brief.updatedLabel(app, b);
        return time.isEmpty() ? date : app.getString(R.string.updated_at, date, time);
    }

    /** "TOP STORY · THE VERGE · 1H" */
    static String kicker(Context app, Brief.Story s, long now) {
        String src = s.source.isEmpty() ? "PromptAI" : s.source;
        String ago = Brief.ago(s.ts, now);
        String line = app.getString(R.string.kicker, app.getString(R.string.top_story), src);
        if (!ago.isEmpty()) line = app.getString(R.string.kicker, line, ago);
        return line.toUpperCase(Locale.getDefault());
    }

    /** "Why it matters: …" with the label in bold. */
    private static CharSequence why(Context app, String text) {
        String label = app.getString(R.string.why_prefix);
        SpannableStringBuilder sb = new SpannableStringBuilder(label).append(' ').append(text);
        sb.setSpan(new StyleSpan(Typeface.BOLD), 0, label.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return sb;
    }

    // ── fitting the stories to the widget's size ──────────────────────────────

    /** Measures text the way the widget's TextViews will lay it out. */
    static final class Measure {
        final Context app;
        final DisplayMetrics dm;
        Measure(Context app) {
            this.app = app;
            this.dm = app.getResources().getDisplayMetrics();
        }
        int px(float dp) { return Math.round(dp * dm.density); }
        float spPx(float sp) { return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, dm); }

        private TextPaint paint(float sp, boolean bold) {
            TextPaint p = new TextPaint(Paint.ANTI_ALIAS_FLAG);
            p.setTextSize(spPx(sp));
            p.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            return p;
        }

        /** Height of one line in dp (no font padding), plus the line's extra spacing. */
        float lineDp(float sp, boolean bold, float extraSp) {
            Paint.FontMetrics fm = paint(sp, bold).getFontMetrics();
            return (fm.descent - fm.ascent + spPx(extraSp)) / dm.density;
        }

        /** How many lines the text needs at this width. */
        int lines(CharSequence text, float sp, boolean bold, float widthDp) {
            if (text == null || text.length() == 0) return 0;
            int w = Math.max(1, px(widthDp));
            StaticLayout l = StaticLayout.Builder.obtain(text, 0, text.length(), paint(sp, bold), w)
                    .setIncludePad(false)
                    .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                    .build();
            return l.getLineCount();
        }
    }

    // sizes from widget_main.xml, widget_header.xml and widget_rows.xml (dp)
    private static final float PAD_X = 14, PAD_Y = 12, HEADER = 32, LEAD_TOP = 8, TEXT_TOP = 8, GAP = 5,
            ROWS_TOP = 6, ROW_PAD = 8, META_TOP = 3, SAFETY = 4, GOOD_PHOTO = 90;

    /**
     * Picks the most text that still leaves a good photo, in this order: the
     * whole headline with two lines of why it matters, then one line, then none,
     * then two-line headlines, then one-line headlines. The photo takes the rest.
     */
    static Fit fit(Measure m, Brief b, int wDp, int hDp) {
        float inner = wDp - 2 * PAD_X;
        float avail = hDp - 2 * PAD_Y - SAFETY;

        float header = Math.max(HEADER, m.lineDp(15, true, 0) + 2 + m.lineDp(11.5f, false, 0));
        float kick = m.lineDp(10.5f, true, 0);
        int titleNeed = Math.max(1, m.lines(b.lead.title, 17, true, inner));
        float titleLine = m.lineDp(17, true, 2);
        int whyNeed = b.lead.why.isEmpty() ? 0 : m.lines(why(m.app, b.lead.why), 13, false, inner);
        float whyLine = m.lineDp(13, false, 2);
        int n = Math.min(MAX_ROWS, b.stories.size());
        int[] rowNeed = new int[n];
        for (int i = 0; i < n; i++) rowNeed[i] = Math.max(1, m.lines(b.stories.get(i).title, 14.5f, false, inner));
        float rowLine = m.lineDp(14.5f, false, 2);
        float meta = META_TOP + m.lineDp(11.5f, false, 0);

        // { headline lines, why lines, headline-row lines }, most text first
        int[][] tries = { {3, 2, 2}, {3, 1, 2}, {3, 0, 2}, {2, 0, 2}, {3, 0, 1}, {2, 0, 1} };
        Fit f = new Fit();
        for (int[] t : tries) {
            f.titleLines = t[0]; f.whyLines = t[1]; f.rowLines = t[2]; f.rows = n;
            float text = TEXT_TOP + kick + GAP + Math.min(t[0], titleNeed) * titleLine
                    + (t[1] > 0 && whyNeed > 0 ? GAP + Math.min(t[1], whyNeed) * whyLine : 0);
            float rows = 0;
            if (n > 0) {
                rows = ROWS_TOP;
                for (int i = 0; i < n; i++) rows += 1 + 2 * ROW_PAD + Math.min(t[2], rowNeed[i]) * rowLine + meta;
            }
            f.photo = Math.max(0, avail - header - LEAD_TOP - text - rows);
            if (f.photo >= GOOD_PHOTO) break;
        }
        return f;
    }

    /**
     * The top story's photo cut to the box's shape with rounded corners. Made at
     * three quarters of the box's size, so it never makes the box taller; the
     * ImageView stretches it to fill.
     */
    static Bitmap tilePhoto(Bitmap src, int wPx, int hPx, int radiusPx) {
        try {
            int w = Math.max(1, Math.round(wPx * 0.75f)), h = Math.max(1, Math.round(hPx * 0.75f));
            Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            BitmapShader shader = new BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
            float scale = Math.max(w / (float) src.getWidth(), h / (float) src.getHeight());
            Matrix mx = new Matrix();
            mx.setScale(scale, scale);
            mx.postTranslate((w - src.getWidth() * scale) / 2f, (h - src.getHeight() * scale) / 2f);
            shader.setLocalMatrix(mx);
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
            p.setShader(shader);
            float r = radiusPx * 0.75f;
            new Canvas(out).drawRoundRect(new RectF(0, 0, w, h), r, r, p);
            return out;
        } catch (Throwable t) {
            return null;
        }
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
