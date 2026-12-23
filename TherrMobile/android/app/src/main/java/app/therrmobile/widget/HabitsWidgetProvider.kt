package app.therrmobile.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.res.Configuration
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import app.therrmobile.MainActivity
import app.therrmobile.R
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlin.math.ceil
import kotlin.math.max

/**
 * Friends with Habits home-screen widget: weekly rank, XP, daily streak, today's check-ins and
 * the top of the leaderboard — friends or everyone, picked on the widget's own toggle.
 *
 * It only renders. The app writes a JSON snapshot through HabitsWidgetModule (built by
 * main/utilities/habitsWidget.ts) and this provider draws it — no network, no auth token here.
 *
 * Fresh data comes from two directions. The app publishes after each dashboard refresh and
 * check-in. Between app sessions the widget asks for it: on every `updatePeriodMillis` tick, on
 * first placement and on a tap of its "updated N ago" label it queues
 * [HabitsWidgetRefreshWorker], which runs the JS refresh task headlessly with the stored session
 * and publishes through the same module. While that runs the label reads "Refreshing…", keyed
 * off a timestamp in prefs that the module clears when JS publishes or gives up (and that this
 * provider ignores once it is old enough to be a crashed task).
 *
 * Taps are explicit intents to MainActivity carrying a `<package>.WIDGET_*` action. The
 * existing shortcut plumbing delivers them to JS: onNewIntent emits "new-intent-action" on a
 * warm start, and InitialIntentModule hands the launch action to Layout on a cold start. The
 * refresh tap is the exception: a broadcast back to this receiver, so it needs no app launch.
 *
 * The Friends / Everyone toggle is the other exception. The snapshot carries both boards, so a
 * tap only records the choice in prefs ([KEY_SCOPE]) and redraws — no launch, no fetch, works
 * offline. The choice outlives refreshes and reboots; until one is made the widget shows the
 * snapshot's own default `scope`.
 *
 * [HabitsStreakWidgetProvider] is a second widget over the same snapshot. The snapshot store,
 * the refresh request and "is any widget placed" live here and cover both, so a streak widget
 * alone on a home screen still keeps the snapshot fresh, and every publish redraws both.
 */
class HabitsWidgetProvider : AppWidgetProvider() {

    override fun onEnabled(context: Context) {
        // The first widget just landed on a home screen. Fill it now rather than at the first
        // periodic tick — the empty state shows "Loading…" until JS publishes.
        requestRefresh(context, HabitsWidgetRefreshWorker.REASON_PLACED)
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        // Ask first so the redraw below already shows "Refreshing…" when a fetch was queued.
        requestRefresh(context, HabitsWidgetRefreshWorker.REASON_PERIODIC)
        val snapshot = readSnapshot(context)
        appWidgetIds.forEach { id -> draw(context, appWidgetManager, id, snapshot) }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        // Resizing changes how many leaderboard rows fit.
        draw(context, appWidgetManager, appWidgetId, readSnapshot(context))
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == refreshAction(context)) {
            requestRefresh(context, HabitsWidgetRefreshWorker.REASON_TAP)
            refreshAll(context)
            return
        }
        if (intent.action == setScopeAction(context)) {
            val scope = intent.getStringExtra(EXTRA_SCOPE)
            if (scope == SCOPE_CONNECTIONS || scope == SCOPE_GLOBAL) {
                prefs(context).edit().putString(KEY_SCOPE, scope).apply()
                drawLeaderboards(context)
            }
            return
        }
        super.onReceive(context, intent)
    }

    companion object {
        const val PREFS_NAME = "habits_widget"
        const val KEY_SNAPSHOT = "snapshot"
        /** Epoch millis of the last refresh request still believed to be running, or absent. */
        const val KEY_REFRESHING_SINCE = "refreshingSince"
        /**
         * Epoch millis of the last refresh request, whatever came of it. Unlike
         * [KEY_REFRESHING_SINCE] nothing clears it: it is what stops a refresh that keeps failing
         * from being asked for again at once. See [MIN_ATTEMPT_INTERVAL_MS].
         */
        const val KEY_LAST_ATTEMPT_AT = "lastAttemptAt"
        /** The board last picked on the toggle, or absent for the snapshot's default. */
        const val KEY_SCOPE = "scope"

        internal const val ACTION_OPEN_APP = "WIDGET_OPEN_APP"
        private const val ACTION_OPEN_LEADERBOARD = "WIDGET_OPEN_LEADERBOARD"
        private const val ACTION_OPEN_LEADERBOARD_GLOBAL = "WIDGET_OPEN_LEADERBOARD_GLOBAL"
        internal const val ACTION_OPEN_TODAY = "WIDGET_OPEN_TODAY"
        private const val ACTION_INVITE_FRIENDS = "WIDGET_INVITE_FRIENDS"
        private const val ACTION_REFRESH = "WIDGET_REFRESH"
        private const val ACTION_SET_SCOPE = "WIDGET_SET_SCOPE"
        private const val EXTRA_SCOPE = "scope"

        /** Must match `HabitsWidgetScope` in main/utilities/habitsWidget.ts. */
        private const val SCOPE_CONNECTIONS = "connections"
        private const val SCOPE_GLOBAL = "global"

        private const val MINUTE_MS = 60L * 1000
        private const val HOUR_MS = 60 * MINUTE_MS
        private const val DAY_MS = 24 * HOUR_MS

        /**
         * A periodic tick within this long of the last publish fetches nothing: the app was just
         * open, and the tick's redraw from the snapshot is all that is needed. A tap always
         * fetches.
         */
        private const val FRESH_ENOUGH_MS = 5 * MINUTE_MS

        /**
         * The least time between two refreshes nobody tapped for, counted from the request, not
         * from its result. A little under the 30-minute `updatePeriodMillis`, so a tick that
         * lands slightly early is not skipped.
         *
         * [FRESH_ENOUGH_MS] cannot do this job, because a failed refresh publishes nothing and
         * leaves the snapshot old. `onUpdate` also runs far more often than the tick: WorkManager
         * switches a receiver component on and off as its queue fills and empties, and Android
         * answers a component change with another APPWIDGET_UPDATE. So each failed refresh asked
         * for the next one, every few seconds, for as long as the token stayed expired (#3627).
         */
        private const val MIN_ATTEMPT_INTERVAL_MS = 25 * MINUTE_MS

        /**
         * How long a refresh request is believed to still be running. The JS task times out at
         * 30s and a cold React host adds a few more, so a flag older than this belongs to a task
         * that died without reporting back; it is ignored rather than left reading "Refreshing…".
         */
        private const val REFRESH_IN_FLIGHT_MS = 60L * 1000

        private fun prefs(context: Context): SharedPreferences =
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        private fun widgetIds(context: Context): IntArray =
            AppWidgetManager.getInstance(context)
                .getAppWidgetIds(ComponentName(context, HabitsWidgetProvider::class.java))

        /**
         * Whether at least one widget of either kind is placed. The refresh worker skips its
         * fetch otherwise.
         */
        fun hasWidgets(context: Context): Boolean =
            widgetIds(context).isNotEmpty() || HabitsStreakWidgetProvider.hasWidgets(context)

        /** Redraw every placed widget, of both kinds, from the stored snapshot. */
        fun refreshAll(context: Context) {
            drawLeaderboards(context)
            HabitsStreakWidgetProvider.drawAll(context)
        }

        /** Redraw the leaderboard widgets only — for a toggle tap, which the streak cannot show. */
        private fun drawLeaderboards(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = widgetIds(context)
            if (ids.isEmpty()) return
            val snapshot = readSnapshot(context)
            ids.forEach { id -> draw(context, manager, id, snapshot) }
        }

        /** End the "Refreshing…" state without a new snapshot, and redraw. */
        fun clearRefreshing(context: Context) {
            prefs(context).edit().remove(KEY_REFRESHING_SINCE).apply()
            refreshAll(context)
        }

        /**
         * Queue a background refresh unless one is already running, or — for anything but a tap —
         * the snapshot is fresh enough already or the last attempt was too recent. Marks the widget
         * as refreshing first, so a redraw that follows shows it.
         */
        fun requestRefresh(context: Context, reason: String) {
            if (!hasWidgets(context)) return
            val prefs = prefs(context)
            val now = System.currentTimeMillis()
            if (isRefreshing(prefs, now)) return
            if (reason != HabitsWidgetRefreshWorker.REASON_TAP) {
                val updatedAt = readSnapshot(context)?.optLong("updatedAt", 0L) ?: 0L
                if (now - updatedAt in 0 until FRESH_ENOUGH_MS) return
                val lastAttemptAt = prefs.getLong(KEY_LAST_ATTEMPT_AT, 0L)
                if (now - lastAttemptAt in 0 until MIN_ATTEMPT_INTERVAL_MS) return
            }
            prefs.edit()
                .putLong(KEY_REFRESHING_SINCE, now)
                .putLong(KEY_LAST_ATTEMPT_AT, now)
                .apply()
            runCatching { HabitsWidgetRefreshWorker.enqueue(context, reason) }
                .onFailure { prefs.edit().remove(KEY_REFRESHING_SINCE).apply() }
        }

        private fun isRefreshing(prefs: SharedPreferences, now: Long): Boolean {
            val since = prefs.getLong(KEY_REFRESHING_SINCE, 0L)
            return since > 0L && now - since in 0 until REFRESH_IN_FLIGHT_MS
        }

        /** Whether a background refresh is believed to be running right now. */
        internal fun isRefreshing(context: Context): Boolean =
            isRefreshing(prefs(context), System.currentTimeMillis())

        internal fun readSnapshot(context: Context): JSONObject? {
            val raw = prefs(context).getString(KEY_SNAPSHOT, null) ?: return null
            return runCatching { JSONObject(raw) }.getOrNull()
        }

        private fun rowsForHeight(heightDp: Int): Int = when {
            heightDp <= 0 -> 1
            heightDp < 150 -> 1
            heightDp < 190 -> 2
            else -> 3
        }

        /**
         * The widget's height in dp in the current orientation. The launcher reports a range, and
         * the two ends are not "small" and "large": OPTION_APPWIDGET_MAX_HEIGHT is the portrait
         * height and OPTION_APPWIDGET_MIN_HEIGHT the (much shorter) landscape one. Reading MIN on
         * a phone in portrait sized the board for landscape and drew one row into room for three.
         */
        private fun currentHeightDp(context: Context, manager: AppWidgetManager, appWidgetId: Int): Int {
            val options = manager.getAppWidgetOptions(appWidgetId)
            val minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)
            val maxHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
            val isLandscape = context.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
            return if (isLandscape || maxHeight <= 0) minHeight else maxHeight
        }

        /** Epoch millis of the period's reset instant (`periodEnd` is a UTC date), or null. */
        private fun periodEndMillis(periodEnd: String?): Long? {
            if (periodEnd.isNullOrEmpty()) return null
            return runCatching {
                SimpleDateFormat("yyyy-MM-dd", Locale.US)
                    .apply { timeZone = TimeZone.getTimeZone("UTC") }
                    .parse(periodEnd)?.time
            }.getOrNull()
        }

        /**
         * "5m ago" / "2h ago" / "3d ago" / "just now", from the snapshot's own label templates
         * so it follows the in-app locale. Empty when the snapshot predates the labels.
         */
        private fun agoLabel(labels: JSONObject, updatedAt: Long, now: Long): String {
            val elapsed = max(0L, now - updatedAt)
            return when {
                elapsed < MINUTE_MS -> labels.optString("justNow")
                elapsed < HOUR_MS -> labels.optString("minutesAgo").replace("{minutes}", (elapsed / MINUTE_MS).toString())
                elapsed < DAY_MS -> labels.optString("hoursAgo").replace("{hours}", (elapsed / HOUR_MS).toString())
                else -> labels.optString("daysAgo").replace("{days}", (elapsed / DAY_MS).toString())
            }
        }

        private fun draw(context: Context, manager: AppWidgetManager, appWidgetId: Int, snapshot: JSONObject?) {
            val views = RemoteViews(context.packageName, R.layout.widget_habits)
            val now = System.currentTimeMillis()
            val isRefreshing = isRefreshing(prefs(context), now)

            if (snapshot == null) {
                views.setViewVisibility(R.id.widget_content, View.GONE)
                views.setViewVisibility(R.id.widget_empty, View.VISIBLE)
                views.setTextViewText(
                    R.id.widget_empty,
                    context.getString(if (isRefreshing) R.string.habits_widget_loading else R.string.habits_widget_empty),
                )
                views.setOnClickPendingIntent(R.id.widget_root, tapIntent(context, ACTION_OPEN_APP, 0))
                manager.updateAppWidget(appWidgetId, views)
                return
            }

            views.setViewVisibility(R.id.widget_empty, View.GONE)
            views.setViewVisibility(R.id.widget_content, View.VISIBLE)

            val labels = snapshot.optJSONObject("labels") ?: JSONObject()
            val today = snapshot.optJSONObject("today") ?: JSONObject()
            val boards = snapshot.optJSONObject("boards")
            val defaultScope = snapshot.optString("scope")
            // A snapshot written before the toggle existed holds one board at the top level; it
            // is drawn as-is, without the toggle, until the next publish replaces it.
            val scope = if (boards == null) {
                defaultScope
            } else {
                prefs(context).getString(KEY_SCOPE, null)?.takeIf { boards.has(it) } ?: defaultScope
            }
            val board = boards?.optJSONObject(scope) ?: snapshot
            val boardLabels = board.optJSONObject("labels") ?: JSONObject()
            val you = board.optJSONObject("you") ?: JSONObject()
            val isFriendsBoard = scope == SCOPE_CONNECTIONS
            val hasFriends = if (snapshot.has("hasFriends")) snapshot.optBoolean("hasFriends") else isFriendsBoard
            val leaderboardAction = if (isFriendsBoard) ACTION_OPEN_LEADERBOARD else ACTION_OPEN_LEADERBOARD_GLOBAL

            val resetAt = periodEndMillis(snapshot.optString("periodEnd", ""))
            val isStaleWeek = resetAt != null && now >= resetAt

            // Header: the Friends / Everyone toggle, or the legacy snapshot's board title.
            if (boards != null) {
                views.setViewVisibility(R.id.widget_scope_toggle, View.VISIBLE)
                views.setViewVisibility(R.id.widget_title, View.GONE)
                drawScopeSegment(
                    context, views, R.id.widget_scope_friends, labels.optString("scopeFriends"),
                    isSelected = isFriendsBoard, scope = SCOPE_CONNECTIONS, requestCode = 5,
                )
                drawScopeSegment(
                    context, views, R.id.widget_scope_global, labels.optString("scopeEveryone"),
                    isSelected = !isFriendsBoard, scope = SCOPE_GLOBAL, requestCode = 6,
                )
            } else {
                views.setViewVisibility(R.id.widget_scope_toggle, View.GONE)
                views.setViewVisibility(R.id.widget_title, View.VISIBLE)
                views.setTextViewText(R.id.widget_title, labels.optString("title"))
            }
            if (resetAt != null && !isStaleWeek) {
                val days = max(1, ceil((resetAt - now).toDouble() / DAY_MS).toInt())
                views.setTextViewText(
                    R.id.widget_reset,
                    labels.optString("resetsIn").replace("{days}", days.toString()),
                )
                views.setViewVisibility(R.id.widget_reset, View.VISIBLE)
            } else {
                // Invisible, not gone: it holds the header's slack that right-aligns the refresh label.
                views.setViewVisibility(R.id.widget_reset, View.INVISIBLE)
            }

            // Freshness. Its own tap target: a refresh, not a launch.
            val ago = agoLabel(labels, snapshot.optLong("updatedAt", 0L), now)
            if (isRefreshing) {
                views.setTextViewText(
                    R.id.widget_updated,
                    labels.optString("refreshing", context.getString(R.string.habits_widget_refreshing)),
                )
            } else {
                views.setTextViewText(R.id.widget_updated, if (ago.isEmpty()) "↻" else "↻ $ago")
            }
            val hintTemplate = labels.optString("refreshHint")
            views.setContentDescription(
                R.id.widget_updated,
                if (hintTemplate.isEmpty() || ago.isEmpty()) {
                    context.getString(R.string.habits_widget_refresh_hint)
                } else {
                    hintTemplate.replace("{ago}", ago)
                },
            )
            views.setOnClickPendingIntent(R.id.widget_updated, refreshIntent(context))

            // Your standing. Last week's rank is wrong the moment the week resets, so say so
            // instead of showing it.
            if (isStaleWeek) {
                views.setViewVisibility(R.id.widget_stats, View.GONE)
                views.setViewVisibility(R.id.widget_new_week, View.VISIBLE)
                views.setTextViewText(R.id.widget_new_week, labels.optString("newWeek"))
            } else {
                views.setViewVisibility(R.id.widget_new_week, View.GONE)
                views.setViewVisibility(R.id.widget_stats, View.VISIBLE)
                val rank = you.optInt("rank", 0)
                views.setTextViewText(R.id.widget_rank, if (rank > 0) "#$rank" else "–")
                views.setTextViewText(R.id.widget_rank_context, boardLabels.optString("rankContext"))
                views.setTextViewText(R.id.widget_points, boardLabels.optString("points"))
                val streak = you.optInt("dailyStreak", 0)
                if (streak > 0) {
                    views.setTextViewText(R.id.widget_streak, "🔥 $streak")
                    views.setViewVisibility(R.id.widget_streak, View.VISIBLE)
                } else {
                    views.setViewVisibility(R.id.widget_streak, View.GONE)
                }
            }
            val leaderboardTap = tapIntent(context, leaderboardAction, 1)
            views.setOnClickPendingIntent(R.id.widget_title, leaderboardTap)
            views.setOnClickPendingIntent(R.id.widget_reset, leaderboardTap)
            views.setOnClickPendingIntent(R.id.widget_stats, leaderboardTap)
            views.setOnClickPendingIntent(R.id.widget_new_week, leaderboardTap)

            // Today's check-ins. Not tied to the leaderboard week, so it is shown either way.
            val total = today.optInt("total", 0)
            val done = today.optInt("done", 0)
            views.setTextViewText(R.id.widget_today_label, labels.optString("today"))
            views.setTextViewText(R.id.widget_today_progress, labels.optString("todayProgress"))
            views.setProgressBar(R.id.widget_today_bar, max(total, 1), if (total > 0) done else 0, false)
            views.setOnClickPendingIntent(R.id.widget_today, tapIntent(context, ACTION_OPEN_TODAY, 2))

            // Top of the board.
            views.removeAllViews(R.id.widget_rows)
            if (!isStaleWeek) {
                val maxRows = rowsForHeight(currentHeightDp(context, manager, appWidgetId))
                val top = board.optJSONArray("top")
                val entryCount = minOf(top?.length() ?: 0, maxRows)
                for (i in 0 until entryCount) {
                    val entry = top!!.optJSONObject(i) ?: continue
                    views.addView(R.id.widget_rows, rowViews(context, entry))
                }
                // No friends yet: ask for the thing the app is named after, on either board.
                if (!hasFriends && entryCount < maxRows) {
                    val invite = RemoteViews(context.packageName, R.layout.widget_habits_invite)
                    invite.setTextViewText(R.id.widget_invite, labels.optString("invite"))
                    invite.setOnClickPendingIntent(R.id.widget_invite, tapIntent(context, ACTION_INVITE_FRIENDS, 3))
                    views.addView(R.id.widget_rows, invite)
                }
            }
            views.setOnClickPendingIntent(R.id.widget_rows, leaderboardTap)

            manager.updateAppWidget(appWidgetId, views)
        }

        /**
         * One half of the toggle. The selected half is filled and bold; tapping it again is a
         * no-op broadcast rather than a missing tap target, so the pill never reads as disabled.
         */
        private fun drawScopeSegment(
            context: Context,
            views: RemoteViews,
            viewId: Int,
            label: String,
            isSelected: Boolean,
            scope: String,
            requestCode: Int,
        ) {
            views.setTextViewText(viewId, label)
            views.setTextColor(
                viewId,
                context.getColor(if (isSelected) R.color.habits_widget_text else R.color.habits_widget_text_muted),
            )
            views.setInt(viewId, "setBackgroundResource", if (isSelected) R.drawable.habits_widget_chip_selected else 0)
            views.setOnClickPendingIntent(viewId, setScopeIntent(context, scope, requestCode))
        }

        private fun rowViews(context: Context, entry: JSONObject): RemoteViews {
            val row = RemoteViews(context.packageName, R.layout.widget_habits_row)
            val isYou = entry.optBoolean("isYou", false)
            row.setTextViewText(R.id.widget_row_rank, entry.optInt("rank", 0).toString())
            row.setTextViewText(R.id.widget_row_name, entry.optString("userName"))
            row.setTextViewText(R.id.widget_row_points, "${entry.optInt("points", 0)} XP")
            val streak = entry.optInt("dailyStreak", 0)
            row.setTextViewText(R.id.widget_row_streak, if (streak > 0) "🔥 $streak" else "")
            val color = context.getColor(if (isYou) R.color.habits_widget_accent else R.color.habits_widget_text)
            row.setTextColor(R.id.widget_row_rank, color)
            row.setTextColor(R.id.widget_row_name, color)
            return row
        }

        internal fun tapIntent(context: Context, actionSuffix: String, requestCode: Int): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                action = "${context.packageName}.$actionSuffix"
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private fun refreshAction(context: Context): String = "${context.packageName}.$ACTION_REFRESH"

        private fun setScopeAction(context: Context): String = "${context.packageName}.$ACTION_SET_SCOPE"

        /**
         * A toggle tap: a broadcast to this receiver, handled in [onReceive]. Each scope needs
         * its own request code — with a shared one, FLAG_UPDATE_CURRENT would rewrite the first
         * intent's extra and both halves would pick the same board.
         */
        private fun setScopeIntent(context: Context, scope: String, requestCode: Int): PendingIntent {
            val intent = Intent(context, HabitsWidgetProvider::class.java).apply {
                action = setScopeAction(context)
                putExtra(EXTRA_SCOPE, scope)
            }
            return PendingIntent.getBroadcast(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        /** The freshness label's tap: a broadcast to this receiver, handled in [onReceive]. */
        private fun refreshIntent(context: Context): PendingIntent {
            val intent = Intent(context, HabitsWidgetProvider::class.java).apply {
                action = refreshAction(context)
            }
            return PendingIntent.getBroadcast(
                context,
                4,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
