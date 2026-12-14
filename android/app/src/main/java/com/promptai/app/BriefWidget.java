package com.promptai.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

/** The "Today in AI" home-screen widget. */
public class BriefWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "com.promptai.app.action.REFRESH";
    private static final int[] BULLETS = {R.id.b1, R.id.b2, R.id.b3};

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        refresh(ctx);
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
                    render(app, fresh, State.OK);
                } else {
                    render(app, Brief.load(app), State.OFFLINE);
                }
            } finally {
                pending.finish();
            }
        }, "promptai-widget").start();
    }

    enum State { OK, UPDATING, OFFLINE }

    /** Draws every PromptAI widget on the home screen. */
    static void render(Context app, Brief b, State state) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(app);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(app, BriefWidget.class));
        if (ids == null || ids.length == 0) return;

        RemoteViews v = new RemoteViews(app.getPackageName(), R.layout.widget_brief);
        String homeLink = Brief.withUtm(Brief.SITE, "android_widget");

        if (b != null) {
            v.setTextViewText(R.id.date, b.date);
            v.setTextViewText(R.id.lead_title, b.leadTitle);
            String why = b.leadWhy.isEmpty() ? "" : "Why it matters: " + b.leadWhy;
            v.setTextViewText(R.id.lead_why, why);
            v.setViewVisibility(R.id.lead_why, why.isEmpty() ? View.GONE : View.VISIBLE);
            v.setViewVisibility(R.id.label_60, b.bullets.isEmpty() ? View.GONE : View.VISIBLE);
            for (int i = 0; i < BULLETS.length; i++) {
                boolean has = i < b.bullets.size();
                v.setTextViewText(BULLETS[i], has ? "•  " + b.bullets.get(i) : "");
                v.setViewVisibility(BULLETS[i], has ? View.VISIBLE : View.GONE);
            }
            v.setOnClickPendingIntent(R.id.lead_box,
                    openApp(app, Brief.withUtm(b.leadLink, "android_widget"), 2));
        } else {
            v.setTextViewText(R.id.date, "");
            v.setTextViewText(R.id.lead_title, app.getString(R.string.loading));
            v.setViewVisibility(R.id.lead_why, View.GONE);
            v.setViewVisibility(R.id.label_60, View.GONE);
            for (int id : BULLETS) v.setViewVisibility(id, View.GONE);
            v.setOnClickPendingIntent(R.id.lead_box, openApp(app, homeLink, 2));
        }

        int status;
        switch (state) {
            case UPDATING: status = R.string.updating; break;
            case OFFLINE: status = R.string.offline; break;
            default: status = R.string.ai_note;
        }
        v.setTextViewText(R.id.status, app.getString(status));

        v.setOnClickPendingIntent(R.id.widget_root, openApp(app, homeLink, 1));
        Intent again = new Intent(app, BriefWidget.class).setAction(ACTION_REFRESH);
        v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(app, 3, again,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

        mgr.updateAppWidget(ids, v);
    }

    private static PendingIntent openApp(Context app, String url, int code) {
        Intent i = new Intent(app, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse(url))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(app, code, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
