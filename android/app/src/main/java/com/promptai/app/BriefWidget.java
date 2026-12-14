package com.promptai.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.widget.RemoteViews;

/** The "Today in AI" home-screen widget: header plus a scrolling list of stories. */
public class BriefWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "com.promptai.app.action.REFRESH";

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

    /** Draws every PromptAI widget on the home screen and reloads its list. */
    static void render(Context app, Brief b, State state) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(app);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(app, BriefWidget.class));
        if (ids == null || ids.length == 0) return;

        for (int id : ids) {
            RemoteViews v = new RemoteViews(app.getPackageName(), R.layout.widget_brief);

            String date = b != null && !b.date.isEmpty() ? b.date : "PromptAI";
            String time = Brief.updatedLabel(app, b);
            String line;
            if (state == State.UPDATING) line = app.getString(R.string.updating_at, date);
            else if (state == State.OFFLINE) line = app.getString(R.string.offline_at, date);
            else if (!time.isEmpty()) line = app.getString(R.string.updated_at, date, time);
            else line = date;
            v.setTextViewText(R.id.updated, line);

            // the list; a per-widget data URI keeps each widget's adapter separate
            Intent svc = new Intent(app, BriefService.class)
                    .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
            svc.setData(Uri.parse("promptai://widget/" + id));
            v.setRemoteAdapter(R.id.list, svc);
            v.setEmptyView(R.id.list, R.id.empty);

            // a tap on any row opens that story in the app (the row adds its link)
            Intent open = new Intent(app, MainActivity.class)
                    .setAction(Intent.ACTION_VIEW)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int mutable = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
            v.setPendingIntentTemplate(R.id.list, PendingIntent.getActivity(app, 10, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | mutable));

            v.setOnClickPendingIntent(R.id.header,
                    openApp(app, Brief.withUtm(Brief.SITE, "android_widget"), 1));
            v.setOnClickPendingIntent(R.id.empty,
                    openApp(app, Brief.withUtm(Brief.SITE, "android_widget"), 2));
            Intent again = new Intent(app, BriefWidget.class).setAction(ACTION_REFRESH);
            v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(app, 3, again,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

            mgr.updateAppWidget(id, v);
        }
        if (state != State.UPDATING) mgr.notifyAppWidgetViewDataChanged(ids, R.id.list);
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
