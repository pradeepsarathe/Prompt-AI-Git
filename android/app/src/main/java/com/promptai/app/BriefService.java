package com.promptai.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

/** Feeds the widget's scrolling list: the lead story, more stories, then "More on PromptAI". */
public class BriefService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext());
    }

    static final class Factory implements RemoteViewsFactory {
        private final Context app;
        private Brief brief;

        Factory(Context app) { this.app = app; }

        @Override public void onCreate() { brief = Brief.load(app); }
        @Override public void onDataSetChanged() { brief = Brief.load(app); }
        @Override public void onDestroy() { }
        @Override public int getViewTypeCount() { return 3; }
        @Override public long getItemId(int position) { return position; }
        @Override public boolean hasStableIds() { return false; }
        @Override public RemoteViews getLoadingView() {
            return new RemoteViews(app.getPackageName(), R.layout.row_loading);
        }

        @Override
        public int getCount() {
            if (brief == null) return 0;
            return 1 + brief.stories.size() + 1;
        }

        @Override
        public RemoteViews getViewAt(int position) {
            Brief b = brief;
            if (b == null) return null;
            RemoteViews v;
            String link;
            if (position == 0) {
                v = new RemoteViews(app.getPackageName(), R.layout.row_lead);
                v.setTextViewText(R.id.kicker, app.getString(R.string.lead_kicker,
                        b.leadSource.isEmpty() ? "PromptAI" : b.leadSource).toUpperCase());
                v.setTextViewText(R.id.title, b.leadTitle);
                if (b.leadWhy.isEmpty()) {
                    v.setViewVisibility(R.id.why, View.GONE);
                } else {
                    v.setViewVisibility(R.id.why, View.VISIBLE);
                    v.setTextViewText(R.id.why, app.getString(R.string.why_prefix, b.leadWhy));
                }
                link = b.leadLink;
            } else if (position <= b.stories.size()) {
                Brief.Story s = b.stories.get(position - 1);
                v = new RemoteViews(app.getPackageName(), R.layout.row_story);
                v.setTextViewText(R.id.title, s.title);
                v.setTextViewText(R.id.meta, (s.source.isEmpty() ? "PromptAI" : s.source).toUpperCase());
                link = s.link;
            } else {
                v = new RemoteViews(app.getPackageName(), R.layout.row_more);
                link = Brief.SITE;
            }
            Intent fill = new Intent().setData(Uri.parse(Brief.withUtm(link, "android_widget")));
            v.setOnClickFillInIntent(R.id.row, fill);
            return v;
        }
    }
}
