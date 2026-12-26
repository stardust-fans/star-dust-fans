-- 全站歌词隐藏名单；只过滤歌词页目录，不修改上游 LRC / ZIP 下载
CREATE TABLE IF NOT EXISTS lrc_blacklist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    album_slug TEXT NOT NULL,
    song_title TEXT NOT NULL DEFAULT '',
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lrc_blacklist_target
ON lrc_blacklist (album_slug, song_title);
