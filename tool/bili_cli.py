#!/usr/bin/env python3
"""本机 B 站抓取 + 直接提交到本站后台的 CLI 工具。

背景：B 站接口会拦截本项目 Cloudflare Workers 的服务器出口（见 agents/decisions.md），
后台"添加歌曲"已改为纯手动录入。这个工具跑在本机（不受那个封锁影响），批量抓取后直接
用后台管理员账号调用 /api/admin/songs 提交，替代一首首手动打开浏览器录入。

依赖：requests

用法：
    python3 tool/bili_cli.py configure                      # 交互式配置站点地址与管理员账号密码
    python3 tool/bili_cli.py add --bvid BV1xxx BV1yyy        # 按 BV 号添加
    python3 tool/bili_cli.py add --search "星尘 原创"          # 按关键词搜索添加
    python3 tool/bili_cli.py add --search "诗岸 原创" --singer 诗岸  # 切换目标歌姬/过滤策略
    python3 tool/bili_cli.py add --uid 123456                # 按 UP 主 UID 添加其投稿
    python3 tool/bili_cli.py add --favlist 123456            # 按收藏夹 ID 添加
    python3 tool/bili_cli.py update                          # 刷新站内全部歌曲的播放数据
    python3 tool/bili_cli.py update --bvid BV1xxx             # 只刷新指定歌曲
    python3 tool/bili_cli.py update --test                   # 测试模式：只更新 cover_url，不覆盖其他字段

已存在的 bvid（含隐藏/标记状态）会自动跳过，不会重复添加或报错中断。

可调参数：
    --limit         最多爬取多少个候选视频（默认 30）
    --delay         请求间隔（秒），调大可避免被 B 站风控（默认 0.34）
    --max-retries   单个视频请求失败时的最大重试次数（默认 3）
    --batch         每批提交的歌曲数量（默认 30）
    --yes           跳过确认提示，直接提交
    --test          测试模式：只更新 cover_url，不覆盖其他字段
    --skip-filter  跳过交互式筛选（适用于收藏夹等纯净数据源）

搜索过滤参数（仅 --search 生效）：
    --singer            目标歌姬 / 过滤策略（默认 星尘）；内置：
                        星尘、诗岸、赤羽、海伊、永夜、苍穹、牧心；
                        也可用站点 key（stardust/shian/chiyu/haiyi/yongye/cangqiong/muxin）
                        或直接传其他关键词自定义策略
    --no-regex-filter   关闭"目标歌姬相关性"过滤（恢复为不过滤）
    --exclude-regex     在默认规则基础上额外排除的标题正则（如 "榜单|合集"）
    --debug-filter      打印每个候选的命中/未命中原因，便于调规则

目标歌姬相关性判定（三组命中两组才保留；非音乐分区需要三组全中）：
    A 标题歌手位   标题里目标歌姬名出现在方括号 / 开头歌手句式 / feat / cover / 翻唱 / 合作分隔处
    B 标题音乐词   标题含原创、曲、歌、翻唱、Cover、殿堂、PV、声库、VOCALOID 等
    C 标签明确歌姬 视频标签含目标歌姬名（如 星尘Infinity / 诗岸 / 赤羽）；
                   SynthV / SV / Synthesizer V 等引擎标签不再单独作为歌姬证据

非音乐分区（日常 / 游戏 / 绘画等）强制三组全中，并且标签里必须有音乐 /
VOCALOID 类语境，避免星穹铁道、游戏角色、同名地点/影视等被吸进曲库。

注意：--singer 只切换过滤策略，不会自动切换投稿站点；导入到其他分站时仍需把
site_url 指向对应子域名（或用 BILI_CLI_SITE_URL 覆盖）。
"""
import argparse
import getpass
import hashlib
import json
import os
import re
import sys
import time
import urllib.parse
from functools import lru_cache
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "tool" / ".bili_cli_config.json"

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")
BILI_HEADERS = {"User-Agent": UA, "Referer": "https://www.bilibili.com/"}

# 与 src/shared/constants.js 保持一致，改动需同步改那边
MASTERPIECE_VIEW_THRESHOLD = 100_000
LEGEND_VIEW_THRESHOLD = 1_000_000

MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
    33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
    26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
    20, 34, 44, 52,
]


# ===== 搜索标题 / 标签的"目标歌姬相关性"过滤规则 =====
#
# 目标：过滤掉搜索接口返回的无关视频（如其他歌姬原创、纯歌名、话题视频、
#      星穹铁道/游戏日常等），保留目标歌姬作为虚拟歌手出现的各类写法。
#      --singer 会把下面所有"目标歌姬"位置替换成对应名字/关键词，复用同一套规则。
# 策略：宁可错杀不可污染。三组信号，音乐分区命中任意两组才保留；
#      非音乐分区必须三组全中：
#   A. 标题里目标歌姬名处于"歌手句式位置"（方括号内 / 开头歌手句式 / feat /
#      cover / 翻唱 / 合作分隔 / 带 Infinity·V4 等明确声库后缀）
#   B. 标题同时含音乐/曲相关词
#   C. 视频标签明确含目标歌姬名（仅此；SynthV / SV 这类引擎标签不是歌姬证据）
#
# 不再把 SynthV / SV 标签当作 C：那会让搜索"星尘"时大量洛天依等 SynthV
# 歌曲只凭 B+C 被吸进来；同时把"非音乐分区需三组全中 + 标签有音乐语境"
# 作为兜底，拦掉星穹铁道、同名地点/影视等只在标题/标签里带歌姬名的稿件。
# 全部贪婪匹配，大小写不敏感。

SINGER_ALIASES = {
    "星尘": "星尘", "stardust": "星尘",
    "诗岸": "诗岸", "shian": "诗岸",
    "赤羽": "赤羽", "chiyu": "赤羽",
    "海伊": "海伊", "haiyi": "海伊",
    "永夜": "永夜", "yongye": "永夜",
    "苍穹": "苍穹", "cangqiong": "苍穹",
    "牧心": "牧心", "muxin": "牧心",
}
DEFAULT_SINGER = "星尘"


def resolve_singer(value):
    """把 --singer 的站点 key / 中文名映射为目标歌姬名；未知值按自定义关键词使用。"""
    text = str(value or "").strip()
    if not text:
        raise ValueError("目标歌姬不能为空")
    return SINGER_ALIASES.get(text.lower(), text)


def singer_arg(value):
    """argparse 用的 --singer 类型。"""
    try:
        return resolve_singer(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(str(exc)) from exc


_SINGER_START_SUFFIXES = (
    r"(?:Infinity|V4|V3|Minus|AI|Clay|∞|官方|Official|原创|翻唱|cover|"
    r"歌曲|合唱|独唱|演唱|摇滚|电子|流行|古风)"
)
_SINGER_VERSION_SUFFIXES = r"(?:Infinity|V4|V3|Minus|AI|Clay|∞|Official|官方)"


@lru_cache(maxsize=None)
def singer_position_re(singer):
    """为目标歌姬构建"标题歌手句式位置"正则。"""
    name = re.escape(resolve_singer(singer))
    return re.compile(
        rf"[\[【][^\]】]*{name}[^\]】]*[\]】]"      # 【星尘】/【星尘/诗岸】/【诗岸/星尘】
        rf"|^\s*{name}{_SINGER_START_SUFFIXES}"  # 开头：星尘原创曲… / 诗岸原创…
        rf"|\b(?:feat|ft|featuring)\.?\s*{name}" # feat.星尘 / ft.诗岸
        rf"|\bcover\s*[.:：]\s*{name}"            # cover.星尘 / cover:诗岸
        rf"|翻唱\s*[.:：]\s*{name}"               # 翻唱:星尘
        rf"|{name}\s*[·xX×&/、和与]\s*\S"         # 星尘·洛天依 / 星尘x诗岸 / 星尘&…
        rf"|{name}\s*{_SINGER_VERSION_SUFFIXES}", # 0ver:yday! / 星尘Infinity
        re.IGNORECASE,
    )


# 旧调用兼容：默认歌姬仍为星尘
_RE_SINGER_POSITION = singer_position_re(DEFAULT_SINGER)

_RE_MUSIC_WORDS = re.compile(
    r"原创|曲|歌|翻唱|cover|feat|ft|"
    r"殿堂|播放|top|投稿|PV|参赛|调校|量贩|调教|"
    r"诞生日|生日|周年|"
    r"虚拟歌手|VOCALOID|V家|每日一尘|声库|五维介质|"
    r"单曲|专辑|EP|曲绘|混音|母带",
    re.IGNORECASE,
)

# 三组信号的键名（调试输出用）
GROUP_TITLE_SINGER = "A 标题歌手位"
GROUP_TITLE_MUSIC = "B 标题音乐词"
GROUP_TAG_SINGER = "C 标签明确歌姬"
GROUP_TAG_STARDUST = GROUP_TAG_SINGER  # 兼容旧名
ALL_GROUPS = (GROUP_TITLE_SINGER, GROUP_TITLE_MUSIC, GROUP_TAG_SINGER)
REQUIRED_GROUPS = 2  # 音乐分区三组里至少命中两组；非音乐分区要求三组全中

# B 站音乐相关分区。typename 命中关键词也按音乐分区处理。
_MUSIC_TYPE_IDS = {3, 28, 29, 30, 31, 59, 193}
_MUSIC_TYPE_RE = re.compile(r"vocaloid|utau|音乐|mv|翻唱|演奏|电音|乐评", re.IGNORECASE)
# 非音乐分区（日常/手书/游戏等）的补充门槛：标签里必须有音乐或 Vocaloid 语境，
# 否则「赤羽」「永夜」「苍穹」等常用词的同名视频容易三组全中而误入。
_MUSIC_CONTEXT_TAG_RE = re.compile(
    r"vocaloid|synth\s*v|synthesizers?\s*v|utau|\bsv\d*\b|virtual\s*singer|"
    r"虚拟歌手|虚拟歌姬|五维介质|平行四界|vsinger|术力口|中术|中v|"
    r"原创音乐|原创歌曲|翻唱|cover|歌曲|音乐",
    re.IGNORECASE,
)


def split_tags(raw_tags):
    """B 站搜索结果的 tag 字段是逗号分隔字符串，也兼容列表。"""
    if not raw_tags:
        return []
    if isinstance(raw_tags, (list, tuple, set)):
        parts = [str(item) for item in raw_tags]
    else:
        parts = re.split(r"[,，、;；|]", str(raw_tags))
    return [part.strip() for part in parts if part and part.strip()]


def is_singer_tag(tag: str, singer: str = DEFAULT_SINGER) -> bool:
    """单个标签是否明确包含目标歌姬名（星尘 / 星尘Infinity / 诗岸 / 诗岸AI 等）。"""
    text = (tag or "").strip()
    if not text:
        return False
    return resolve_singer(singer).lower() in text.lower()


# 兼容旧调用名（默认仍按星尘）
is_stardust_tag = is_singer_tag


def match_singer_tags(raw_tags, singer: str = DEFAULT_SINGER):
    """返回命中的目标歌姬标签列表（调试输出用）。"""
    target = resolve_singer(singer).lower()
    return [tag for tag in split_tags(raw_tags) if target in tag.lower()]


# 兼容旧调用名（默认仍按星尘）
match_stardust_tags = match_singer_tags


def is_music_partition(typename="", typeid=None):
    """是否属于音乐相关分区（VOCALOID·UTAU / MV / 收录音乐等）。"""
    name = str(typename or "")
    if name and _MUSIC_TYPE_RE.search(name):
        return True
    try:
        return int(typeid) in _MUSIC_TYPE_IDS
    except (TypeError, ValueError):
        return False


def has_music_context_tag(raw_tags):
    """标签里是否至少有一个音乐 / Vocaloid 语境词。"""
    return any(_MUSIC_CONTEXT_TAG_RE.search(tag) for tag in split_tags(raw_tags))


def classify_groups(title, raw_tags="", singer: str = DEFAULT_SINGER):
    """算出标题/标签命中了哪几组信号，返回 (命中组列表, 命中的标签列表)。"""
    singer = resolve_singer(singer)
    text = title or ""
    hits = []
    if singer_position_re(singer).search(text):
        hits.append(GROUP_TITLE_SINGER)
    if _RE_MUSIC_WORDS.search(text):
        hits.append(GROUP_TITLE_MUSIC)
    matched_tags = match_singer_tags(raw_tags, singer)
    if matched_tags:
        hits.append(GROUP_TAG_SINGER)
    return hits, matched_tags


def is_singer_related(title, raw_tags="", typename="", typeid=None,
                      singer: str = DEFAULT_SINGER) -> bool:
    """标题 + 标签是否与目标歌姬相关（音乐分区两组，非音乐分区三组）。"""
    music_partition = is_music_partition(typename, typeid)
    if not music_partition and not has_music_context_tag(raw_tags):
        return False
    hits, _ = classify_groups(title, raw_tags, singer)
    required = REQUIRED_GROUPS if music_partition else 3
    return len(hits) >= required


def is_stardust_related(title, raw_tags="", typename="", typeid=None,
                        singer: str = DEFAULT_SINGER) -> bool:
    """兼容旧调用名：默认按星尘过滤。"""
    return is_singer_related(title, raw_tags, typename, typeid, singer)


def build_exclude_regex(pattern):
    """把 --exclude-regex 字符串编译成正则，非法则退出。"""
    if not pattern:
        return None
    try:
        return re.compile(pattern, re.IGNORECASE)
    except re.error as e:
        print(f"❌ --exclude-regex 不是合法正则: {e}", file=sys.stderr)
        sys.exit(1)


def should_keep_title(title, raw_tags="", exclude_re=None, typename="", typeid=None,
                      singer: str = DEFAULT_SINGER):
    """综合判定是否保留：先看目标歌姬三组信号，再看用户额外排除。返回 (keep, 原因)。"""
    music_partition = is_music_partition(typename, typeid)
    required = REQUIRED_GROUPS if music_partition else 3
    hits, matched_tags = classify_groups(title, raw_tags, singer)
    if not music_partition and not has_music_context_tag(raw_tags):
        return False, "非音乐分区且标签无音乐/VOCALOID语境"
    if len(hits) < required:
        if not hits:
            return False, "0/3 组"
        if not music_partition:
            return False, f"{len(hits)}/3 组（{' + '.join(hits)}；非音乐分区需 3/3）"
        return False, f"{len(hits)}/3 组（{' + '.join(hits)}）"
    if exclude_re and exclude_re.search(title or ""):
        return False, "命中 --exclude-regex"
    detail = f" {len(hits)}/3 组（{' + '.join(hits)}）"
    if not music_partition:
        detail += " 非音乐分区"
    if matched_tags:
        detail += f" 标签：{'/'.join(matched_tags)}"
    return True, detail.strip()


# ===== 配置 =====

def load_config():
    if not CONFIG_PATH.exists():
        print("❌ 尚未配置，先运行: python3 tool/bili_cli.py configure", file=sys.stderr)
        sys.exit(1)
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    config["site_url"] = os.environ.get("BILI_CLI_SITE_URL", config.get("site_url", ""))
    config["username"] = os.environ.get("BILI_CLI_USERNAME", config.get("username", ""))
    config["password"] = os.environ.get("BILI_CLI_PASSWORD", config.get("password", ""))
    return config


def cmd_configure(_args):
    print("配置本地 CLI 工具（写入 tool/.bili_cli_config.json，已在 .gitignore，不会被提交）\n")
    default_url = "https://stardustinfinity.top"
    site_url = input(f"站点地址 [{default_url}]: ").strip() or default_url
    username = input("管理员用户名: ").strip()
    password = getpass.getpass("管理员密码（不会回显）: ")
    if not username or not password:
        print("❌ 用户名和密码不能为空", file=sys.stderr)
        sys.exit(1)

    config = {"site_url": site_url.rstrip("/"), "username": username, "password": password}
    CONFIG_PATH.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
    os.chmod(CONFIG_PATH, 0o600)
    print(f"\n✅ 已写入 {CONFIG_PATH}")


# ===== WBI 签名（搜索 / UP 主投稿列表需要，算法见 bilibili-API-collect 社区文档） =====

def get_wbi_keys():
    r = requests.get("https://api.bilibili.com/x/web-interface/nav", headers=BILI_HEADERS, timeout=10)
    wbi_img = r.json()["data"]["wbi_img"]
    img_key = wbi_img["img_url"].rsplit("/", 1)[-1].split(".")[0]
    sub_key = wbi_img["sub_url"].rsplit("/", 1)[-1].split(".")[0]
    return img_key, sub_key


def get_mixin_key(orig):
    return "".join(orig[i] for i in MIXIN_KEY_ENC_TAB)[:32]


def wbi_sign(params, img_key, sub_key):
    mixin_key = get_mixin_key(img_key + sub_key)
    params = dict(params)
    params["wts"] = round(time.time())
    params = dict(sorted(params.items()))
    query = urllib.parse.urlencode(params)
    params["w_rid"] = hashlib.md5((query + mixin_key).encode()).hexdigest()
    return params


def strip_html(text):
    return re.sub(r"<[^>]+>", "", text or "")


class BiliRiskControl(Exception):
    """B 站接口触发风控/反爬（返回非 JSON 挑战页，或 code=-352 等风控错误码）。"""


def safe_bili_json(response, context):
    try:
        data = response.json()
    except ValueError:
        raise BiliRiskControl(f"{context}：接口返回非 JSON（疑似风控挑战页），过一会再试")
    if data.get("code") == -352:
        raise BiliRiskControl(f"{context}：触发风控校验失败（code -352），过一会再试，不要短时间内反复调用")
    return data


# ===== B 站数据源 =====

def fetch_video_detail(bvid, max_retries=3, delay=0.34):
    """
    单视频完整信息。
    支持自动重试：请求失败时等待递增时间后重试，最多重试 max_retries 次。
    重试全部失败后抛出异常。
    """
    url = f"https://api.bilibili.com/x/web-interface/view?bvid={bvid}"
    last_exception = None

    for attempt in range(max_retries):
        try:
            time.sleep(delay)
            r = requests.get(url, headers=BILI_HEADERS, timeout=15)
            data = safe_bili_json(r, bvid)
            if data.get("code") != 0:
                raise RuntimeError(f"{bvid}: {data.get('message', '未知错误')}")

            d = data["data"]
            owner = d.get("owner") or {}
            stat = d.get("stat") or {}
            return {
                "bvid": d.get("bvid"),
                "title": d.get("title") or "",
                "description": d.get("desc") or "",
                "cover_url": (d.get("pic") or "").replace("http://", "https://"),
                "duration": d.get("duration") or 0,
                "pubdate": d.get("pubdate") or 0,
                "owner_name": owner.get("name") or "",
                "owner_mid": owner.get("mid"),
                "stats": {
                    "view": stat.get("view", 0),
                    "like": stat.get("like", 0),
                    "coin": stat.get("coin", 0),
                    "favorite": stat.get("favorite", 0),
                    "reply": stat.get("reply", 0),
                    "danmaku": stat.get("danmaku", 0),
                    "share": stat.get("share", 0),
                },
            }

        except (requests.exceptions.ConnectionError,
                requests.exceptions.Timeout,
                requests.exceptions.RequestException) as e:
            last_exception = e
            if attempt < max_retries - 1:
                wait_time = (attempt + 1) * 2
                print(f"  ⚠️ 第{attempt+1}次请求失败，等待{wait_time}秒后重试... ({e})")
                time.sleep(wait_time)
            else:
                print(f"  ❌ 重试{max_retries}次后仍失败: {e}")
                raise RuntimeError(f"{bvid}: 重试{max_retries}次后仍无法获取信息") from e

        except BiliRiskControl as e:
            last_exception = e
            if attempt < max_retries - 1:
                wait_time = (attempt + 1) * 3
                print(f"  ⚠️ 触发风控，等待{wait_time}秒后重试... ({e})")
                time.sleep(wait_time)
            else:
                raise RuntimeError(f"{bvid}: 触发风控，重试{max_retries}次后仍被拒绝") from e

        except Exception as e:
            last_exception = e
            if attempt < max_retries - 1:
                wait_time = (attempt + 1) * 2
                print(f"  ⚠️ 第{attempt+1}次请求异常，等待{wait_time}秒后重试... ({e})")
                time.sleep(wait_time)
            else:
                raise

    raise RuntimeError(f"{bvid}: 所有重试均失败") from last_exception
def discover_by_search(keyword, limit, delay=0.34,
                       apply_filter=True, exclude_re=None, debug_filter=False,
                       singer=DEFAULT_SINGER):
    """按关键词搜索候选 bvid。

    apply_filter=True 时对搜索结果做"目标歌姬相关性"过滤（零额外请求，
    直接用搜索接口自带的 title / tag / typename / typeid 字段，标题先
    strip_html 再匹配）。音乐分区三组信号命中两组即保留；非音乐分区要求
    标题歌手位、标题音乐词、标签明确目标歌姬三组全中，且标签带音乐语境。
    """
    singer = resolve_singer(singer)
    img_key, sub_key = get_wbi_keys()
    bvids = []
    page = 1
    total_raw = 0          # 过滤前累计
    filtered_out = []      # 被过滤的标题（用于统计/调试）
    while len(bvids) < limit:
        time.sleep(delay)
        params = wbi_sign({"search_type": "video", "keyword": keyword, "page": page}, img_key, sub_key)
        r = requests.get("https://api.bilibili.com/x/web-interface/wbi/search/type",
                          params=params, headers=BILI_HEADERS, timeout=15)
        try:
            data = safe_bili_json(r, "搜索")
        except BiliRiskControl as e:
            print(f"⚠️ {e}", file=sys.stderr)
            break
        if data.get("code") != 0:
            print(f"⚠️ 搜索接口返回错误: {data.get('message')}", file=sys.stderr)
            break
        results = (data.get("data") or {}).get("result") or []
        if not results:
            break
        for item in results:
            bvid = item.get("bvid")
            if not bvid:
                continue
            total_raw += 1
            if apply_filter:
                raw_title = strip_html(item.get("title") or "")
                raw_tags = item.get("tag") or item.get("tags") or ""
                keep, reason = should_keep_title(
                    raw_title, raw_tags, exclude_re,
                    typename=item.get("typename") or "",
                    typeid=item.get("typeid"),
                    singer=singer,
                )
                if debug_filter:
                    mark = "✅" if keep else "❌"
                    part = item.get("typename") or "未知分区"
                    print(f"  {mark} [{reason} | {part}] {raw_title[:60]}")
                if not keep:
                    filtered_out.append(raw_title)
                    continue
            bvids.append(bvid)
            if len(bvids) >= limit:
                break
        page += 1
        if page > 20:
            break

    if apply_filter:
        print(f"🧹 目标歌姬「{singer}」相关性过滤：候选 {total_raw} 个 → 保留 {len(bvids[:limit])} 个 → 排除 {len(filtered_out)} 个")
        if debug_filter:
            for title in filtered_out[:20]:
                print(f"  · 排除：{title[:60]}")
    return bvids[:limit]


def discover_by_uid(mid, limit, delay=0.34):
    img_key, sub_key = get_wbi_keys()
    bvids = []
    page = 1
    ps = 30
    while len(bvids) < limit:
        time.sleep(delay)
        params = wbi_sign({"mid": mid, "ps": ps, "pn": page, "order": "pubdate"}, img_key, sub_key)
        r = requests.get("https://api.bilibili.com/x/space/wbi/arc/search",
                          params=params, headers=BILI_HEADERS, timeout=15)
        try:
            data = safe_bili_json(r, "UP 主投稿列表")
        except BiliRiskControl as e:
            print(f"⚠️ {e}", file=sys.stderr)
            break
        if data.get("code") != 0:
            print(f"⚠️ UP 主投稿接口返回错误: {data.get('message')}", file=sys.stderr)
            break
        vlist = (((data.get("data") or {}).get("list") or {}).get("vlist")) or []
        if not vlist:
            break
        for item in vlist:
            bvid = item.get("bvid")
            if bvid:
                bvids.append(bvid)
            if len(bvids) >= limit:
                break
        page += 1
        if page > 50:
            break
    return bvids[:limit]


def discover_by_favlist(media_id, limit, delay=0.34):
    bvids = []
    page = 1
    ps = 20
    while len(bvids) < limit:
        time.sleep(delay)
        params = {"media_id": media_id, "pn": page, "ps": ps, "platform": "web"}
        r = requests.get("https://api.bilibili.com/x/v3/fav/resource/list",
                          params=params, headers=BILI_HEADERS, timeout=15)
        try:
            data = safe_bili_json(r, "收藏夹")
        except BiliRiskControl as e:
            print(f"⚠️ {e}", file=sys.stderr)
            break
        if data.get("code") != 0:
            print(f"⚠️ 收藏夹接口返回错误: {data.get('message')}", file=sys.stderr)
            break
        medias = (data.get("data") or {}).get("medias") or []
        if not medias:
            break
        for item in medias:
            bvid = item.get("bvid")
            if bvid:
                bvids.append(bvid)
            if len(bvids) >= limit:
                break
        has_more = ((data.get("data") or {}).get("has_more"))
        page += 1
        if not has_more or page > 50:
            break
    return bvids[:limit]


def compute_tiers(view_count):
    return {
        "is_masterpiece": view_count >= MASTERPIECE_VIEW_THRESHOLD,
        "is_legend": view_count >= LEGEND_VIEW_THRESHOLD,
    }


# ===== 本站后台 API =====

class SiteClient:
    def __init__(self, base_url, username, password):
        self.base_url = base_url.rstrip("/")
        self.username = username
        self.password = password
        self.token = None

    def login(self):
        r = requests.post(f"{self.base_url}/api/admin/verify",
                           json={"username": self.username, "password": self.password}, timeout=15)
        data = r.json()
        if not data.get("success"):
            raise RuntimeError(f"登录失败: {data.get('error', '未知错误')}")
        self.token = data["token"]

    def _headers(self):
        return {"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"}

    def list_songs(self):
        """管理员接口分页拉全部歌曲（含隐藏/标记，排除已删除），避免漏判已存在。"""
        if not self.token:
            self.login()
        songs = []
        limit = 1000
        offset = 0
        while True:
            r = requests.get(
                f"{self.base_url}/api/admin/songs",
                params={"limit": limit, "offset": offset},
                headers=self._headers(),
                timeout=30,
            )
            r.raise_for_status()
            batch = r.json()
            if not isinstance(batch, list):
                raise RuntimeError(f"歌曲列表接口返回异常: {batch}")
            if not batch:
                break
            songs.extend(batch)
            if len(batch) < limit:
                break
            offset += limit
        return songs

    def create_song(self, payload):
        r = requests.post(f"{self.base_url}/api/admin/songs", json=payload, headers=self._headers(), timeout=30)
        return r.status_code, r.json()

    def update_song(self, song_id, payload):
        r = requests.put(f"{self.base_url}/api/admin/songs/{song_id}", json=payload,
                          headers=self._headers(), timeout=30)
        return r.status_code, r.json()
def build_add_payload(detail):
    """构建添加歌曲的 payload，直接存 cover_url，不再转 base64"""
    tiers = compute_tiers(detail["stats"]["view"])
    payload = {
        "bvid": detail["bvid"],
        "title": strip_html(detail["title"]),
        "description": strip_html(detail["description"]),
        "cover_url": detail.get("cover_url", ""),
        "duration": detail["duration"],
        "pubdate": detail["pubdate"],
        "owner": {"name": detail["owner_name"], "mid": detail["owner_mid"], "face": None},
        "stats": detail["stats"],
        "special_tags": [],
        "collaboration_details": None,
        "status": "published",
        "flag_reason": None,
        **tiers,
        "is_national_team": False,
        "is_gods_descend": False,
    }
    return payload


# ===== 交互式候选列表筛选 =====

def filter_candidates(todo_bvids, args):
    """
    对 todo_bvids 中的每个 bvid 获取详情，展示列表，让用户输入要排除的序号。
    返回 (filtered_bvids, details_cache)
    其中 details_cache 是 dict: bvid -> detail 对象，供后续复用。
    """
    if not todo_bvids:
        return [], {}

    print("\n📋 正在获取候选视频详情用于筛选...")
    details_cache = {}
    display_items = []

    for idx, bvid in enumerate(todo_bvids, start=1):
        print(f"  [{idx}/{len(todo_bvids)}] 获取 {bvid} ...", end=" ", flush=True)
        try:
            detail = fetch_video_detail(bvid, max_retries=args.max_retries, delay=args.delay)
            details_cache[bvid] = detail
            title_short = detail['title'][:40] + "..." if len(detail['title']) > 40 else detail['title']
            duration_min = detail['duration'] // 60
            display_items.append({
                "idx": idx,
                "bvid": bvid,
                "title": title_short,
                "owner": detail['owner_name'],
                "duration": f"{duration_min}:{detail['duration'] % 60:02d}",
            })
            print(f"✅ {title_short}")
        except Exception as e:
            print(f"❌ 获取失败: {e}")
            # 失败时仍保留占位，但标记为无法获取
            display_items.append({
                "idx": idx,
                "bvid": bvid,
                "title": "❌ 获取失败",
                "owner": "?",
                "duration": "?",
            })

    # 打印表格
    print("\n" + "=" * 80)
    print("候选视频列表（请检查是否均为目标歌姬相关，排除无关项）")
    print("-" * 80)
    print(f"{'序号':<6} {'BVID':<14} {'标题':<42} {'UP主':<16} {'时长'}")
    print("-" * 80)
    for item in display_items:
        print(f"{item['idx']:<6} {item['bvid']:<14} {item['title']:<42} {item['owner']:<16} {item['duration']}")
    print("=" * 80)

    # 交互输入
    while True:
        exclude_input = input("\n请输入要排除的序号（多个用空格/逗号分隔，空或0表示不排除）: ").strip()
        if not exclude_input or exclude_input == "0":
            return todo_bvids, details_cache

        # 解析序号
        exclude_indices = set()
        valid = True
        for part in exclude_input.replace(",", " ").split():
            try:
                num = int(part)
                if 1 <= num <= len(display_items):
                    exclude_indices.add(num)
                else:
                    print(f"⚠️ 序号 {num} 超出范围（1-{len(display_items)}），请重新输入")
                    valid = False
                    break
            except ValueError:
                print(f"⚠️ 无法识别 '{part}'，请输入数字序号")
                valid = False
                break

        if not valid:
            continue

        if not exclude_indices:
            return todo_bvids, details_cache

        # 构建过滤后的列表
        filtered = []
        for item in display_items:
            if item["idx"] not in exclude_indices:
                filtered.append(item["bvid"])

        print(f"✅ 已排除 {len(exclude_indices)} 个，剩余 {len(filtered)} 个")
        return filtered, details_cache


# ===== 命令 =====

def cmd_add(args):
    config = load_config()
    client = SiteClient(config["site_url"], config["username"], config["password"])
    client.login()
    print(f"✅ 已登录 {config['site_url']}（{config['username']}）")
    print(f"⚙️  请求间隔: {args.delay}s，最大重试: {args.max_retries} 次，每批提交: {args.batch} 首，最多爬取: {args.limit} 个")

    # ===== 新增：编译 --exclude-regex =====
    exclude_re = build_exclude_regex(args.exclude_regex)

    if not args.search and args.singer != DEFAULT_SINGER:
        print("ℹ️ --singer/--strategy 只影响 --search 的相关性过滤；当前来源不启用过滤。")

    if args.bvid:
        bvids = args.bvid
    elif args.search:
        print(f"🔍 搜索「{args.search}」（目标歌姬：{args.singer}）...")
        # ===== 搜索阶段做目标歌姬相关性过滤 =====
        bvids = discover_by_search(
            args.search, args.limit, delay=args.delay,
            apply_filter=not args.no_regex_filter,
            exclude_re=exclude_re,
            debug_filter=args.debug_filter,
            singer=args.singer,
        )
    elif args.uid:
        print(f"🔍 拉取 UID {args.uid} 的投稿列表...")
        bvids = discover_by_uid(args.uid, args.limit, delay=args.delay)
    elif args.favlist:
        print(f"🔍 拉取收藏夹 {args.favlist}...")
        bvids = discover_by_favlist(args.favlist, args.limit, delay=args.delay)
    else:
        print("❌ 需要指定 --bvid / --search / --uid / --favlist 之一", file=sys.stderr)
        sys.exit(1)

    bvids = list(dict.fromkeys(bvids))
    if not bvids:
        print("没有找到任何视频")
        return
    print(f"共 {len(bvids)} 个候选：{', '.join(bvids[:10])}{' ...' if len(bvids) > 10 else ''}")

    existing = {s["bvid"] for s in client.list_songs()}
    todo = [b for b in bvids if b not in existing]
    skipped_existing = len(bvids) - len(todo)
    if skipped_existing:
        print(f"跳过 {skipped_existing} 个已存在的 bvid")
    if not todo:
        print("没有新视频需要添加")
        return

    # ===== 交互式筛选 =====
    print(f"\n📋 共 {len(todo)} 个新视频，将获取详细信息供你筛选...")
    if args.skip_filter:
        print("⏭️ 已跳过交互式筛选（--skip-filter），将直接提交所有候选")
        detail_cache = {}  # 不预获取，提交时按需获取
    else:
        todo, detail_cache = filter_candidates(todo, args)
        if not todo:
            print("已排除所有候选，取消添加")
            return
    # 确认提交
    if not args.yes:
        confirm = input(f"\n确认添加以上 {len(todo)} 首歌曲？[y/N] ").strip().lower()
        if confirm != "y":
            print("已取消")
            return

    # 提交（优先使用缓存中的 detail）
    added = failed = 0
    for batch_start in range(0, len(todo), args.batch):
        batch = todo[batch_start:batch_start + args.batch]
        print(f"\n📦 第 {batch_start//args.batch + 1} 批 ({len(batch)} 首)")

        for i, bvid in enumerate(batch, 1):
            print(f"[{i}/{len(batch)}] {bvid} ...", end=" ", flush=True)
            try:
                # 优先从缓存取，取不到再请求
                detail = detail_cache.get(bvid)
                if detail is None:
                    detail = fetch_video_detail(bvid, max_retries=args.max_retries, delay=args.delay)
                payload = build_add_payload(detail)
                status, resp = client.create_song(payload)
                if status == 409:
                    print("已存在，跳过")
                elif 200 <= status < 300:
                    print(f"✅ {detail['title'][:30]}")
                    added += 1
                else:
                    print(f"❌ {resp.get('error', status)}")
                    failed += 1
            except RuntimeError as e:
                print(f"❌ 重试失败，跳过该视频: {e}")
                failed += 1
            except Exception as e:
                print(f"❌ 未知错误: {e}")
                failed += 1

        if batch_start + args.batch < len(todo):
            print(f"⏳ 休息 3 秒后继续下一批...")
            time.sleep(3)

    print(f"\n完成：新增 {added}，失败 {failed}，跳过 {skipped_existing}")


def cmd_update(args):
    config = load_config()
    client = SiteClient(config["site_url"], config["username"], config["password"])
    print("🔐 正在登录...")
    client.login()
    print(f"✅ 已登录 {config['site_url']}（{config['username']}）")
    print(f"⚙️  请求间隔: {args.delay}s，最大重试: {args.max_retries} 次")

    # ===== 测试模式：直接处理，不拉取 D1 =====
    if args.test:
        print("🧪 测试模式：只更新 cover_url，不覆盖其他字段")

        # 如果有 --bvid，直接用指定的 BV 号
        if args.bvid:
            bvids = args.bvid
            print(f"🎯 指定的 BV 号: {', '.join(bvids)}")
            # 需要从 D1 获取这些 BV 的 id
            print("📥 正在从 D1 获取歌曲列表...")
            songs = client.list_songs()
            # 过滤出指定的 BV
            songs = [s for s in songs if s.get("bvid") in bvids]
        else:
            # 没有指定 BV，拉取全部，只更新 cover_url 为空的
            print("📥 正在从 D1 获取歌曲列表...")
            songs = client.list_songs()
            songs = [s for s in songs if not s.get("cover_url")]
            print(f"📊 需要更新 cover_url 的歌曲: {len(songs)} 首")

        if not songs:
            print("没有需要更新的歌曲")
            return

        print(f"📊 实际需要更新 {len(songs)} 首歌曲")
        print("开始更新...")

        updated = failed = 0
        for i, song in enumerate(songs, 1):
            bvid = song["bvid"]
            print(f"[{i}/{len(songs)}] {bvid} ...", end=" ", flush=True)
            try:
                print("请求B站...", end=" ", flush=True)
                detail = fetch_video_detail(bvid, max_retries=args.max_retries, delay=args.delay)
                cover_url = detail.get("cover_url", "")
                if not cover_url:
                    print("❌ 获取封面失败")
                    failed += 1
                    continue

                print("提交更新...", end=" ", flush=True)
                payload = {"cover_url": cover_url}
                status, resp = client.update_song(song["id"], payload)
                if 200 <= status < 300:
                    print(f"✅ {cover_url[:40]}...")
                    updated += 1
                else:
                    print(f"❌ {resp.get('error', status)}")
                    failed += 1
            except RuntimeError as e:
                print(f"❌ 重试失败，跳过该视频: {e}")
                failed += 1
            except Exception as e:
                print(f"❌ 未知错误: {e}")
                failed += 1

        print(f"\n完成：更新 {updated}，失败 {failed}")
        return

    # ===== 正常模式：拉取全部歌曲，更新所有字段 =====
    print("📥 正在从 D1 获取歌曲列表...")
    songs = client.list_songs()
    print(f"📊 获取到 {len(songs)} 首歌曲")

    if args.bvid:
        wanted = set(args.bvid)
        print(f"🎯 只更新指定的 {len(wanted)} 个 BV 号")
        songs = [s for s in songs if s["bvid"] in wanted]
        missing = wanted - {s["bvid"] for s in songs}
        if missing:
            print(f"⚠️ 站内没有这些 bvid，跳过：{', '.join(missing)}", file=sys.stderr)

    if not songs:
        print("没有需要更新的歌曲")
        return

    print(f"📊 实际需要更新 {len(songs)} 首歌曲")
    print("开始更新...")

    updated = failed = 0
    for i, song in enumerate(songs, 1):
        bvid = song["bvid"]
        print(f"[{i}/{len(songs)}] {bvid} ...", end=" ", flush=True)
        try:
            print("请求B站...", end=" ", flush=True)
            detail = fetch_video_detail(bvid, max_retries=args.max_retries, delay=args.delay)
            print("获取成功，准备更新...", end=" ", flush=True)

            tiers = compute_tiers(detail["stats"]["view"])
            payload = {
                "title": strip_html(detail["title"]),
                "description": strip_html(detail["description"]),
                "cover_url": detail.get("cover_url", ""),
                "duration": detail["duration"],
                "pubdate": detail["pubdate"],
                "owner": {"name": detail["owner_name"], "mid": detail["owner_mid"], "face": None},
                "stats": detail["stats"],
                "special_tags": song.get("special_tags") or [],
                "collaboration_details": song.get("collaboration_details"),
                "status": song.get("status", "published"),
                "flag_reason": None,
                "is_national_team": song.get("is_national_team", False),
                "is_gods_descend": song.get("is_gods_descend", False),
                **tiers,
            }

            print("提交更新...", end=" ", flush=True)
            status, resp = client.update_song(song["id"], payload)
            if 200 <= status < 300:
                view = detail["stats"]["view"]
                tag = "🌟传说曲" if tiers["is_legend"] else ("🏆殿堂曲" if tiers["is_masterpiece"] else "")
                print(f"✅ 播放 {view:,} {tag}")
                updated += 1
            else:
                print(f"❌ {resp.get('error', status)}")
                failed += 1
        except RuntimeError as e:
            print(f"❌ 重试失败，跳过该视频: {e}")
            failed += 1
        except Exception as e:
            print(f"❌ 未知错误: {e}")
            failed += 1

    print(f"\n完成：更新 {updated}，失败 {failed}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("configure", help="配置站点地址与管理员账号密码").set_defaults(func=cmd_configure)

    p_add = sub.add_parser("add", help="发现并添加新歌曲")
    src = p_add.add_mutually_exclusive_group(required=True)
    src.add_argument("--bvid", nargs="+", metavar="BV...", help="按 BV 号列表添加")
    src.add_argument("--search", metavar="关键词", help="按关键词搜索添加")
    src.add_argument("--uid", type=int, metavar="UID", help="按 UP 主 UID 添加其投稿")
    src.add_argument("--favlist", type=int, metavar="MEDIA_ID", help="按收藏夹 ID 添加")
    p_add.add_argument("--limit", type=int, default=30, help="最多爬取多少个候选视频（默认 30）")
    p_add.add_argument("--delay", type=float, default=0.34, help="请求间隔（秒），调大可避免被 B 站风控（默认 0.34）")
    p_add.add_argument("--max-retries", type=int, default=3, help="单个视频请求失败时的最大重试次数（默认 3）")
    p_add.add_argument("--batch", type=int, default=30, help="每批提交的歌曲数量（默认 30）")
    p_add.add_argument("--yes", action="store_true", help="跳过确认提示，直接提交")
    p_add.add_argument("--skip-filter", action="store_true", help="跳过交互式筛选（适用于收藏夹等纯净数据源）")
    # ===== 搜索过滤参数 =====
    p_add.add_argument(
        "--singer", "--strategy", dest="singer", type=singer_arg, default=DEFAULT_SINGER,
        metavar="歌姬",
        help="目标歌姬 / 过滤策略（默认 星尘）；支持 星尘、诗岸、赤羽、海伊、永夜、苍穹、牧心，"
             "也可用 stardust/shian/chiyu/haiyi/yongye/cangqiong/muxin 或直接传其他关键词",
    )
    p_add.add_argument("--no-regex-filter", action="store_true", help="关闭搜索结果的目标歌姬相关性正则过滤")
    p_add.add_argument("--exclude-regex", metavar="PATTERN", default=None, help="额外排除的标题正则（仅 --search 生效）")
    p_add.add_argument("--debug-filter", action="store_true", help="打印每个候选的命中/未命中原因")
    p_add.set_defaults(func=cmd_add)

    p_update = sub.add_parser("update", help="刷新已有歌曲的播放数据（不传 --bvid 则刷新全部）")
    p_update.add_argument("--bvid", nargs="+", metavar="BV...", help="只刷新指定 bvid")
    p_update.add_argument("--delay", type=float, default=0.34, help="请求间隔（秒），调大可避免被 B 站风控（默认 0.34）")
    p_update.add_argument("--max-retries", type=int, default=3, help="单个视频请求失败时的最大重试次数（默认 3）")
    p_update.add_argument("--test", action="store_true", help="测试模式：只更新 cover_url，不覆盖其他字段")
    p_update.add_argument("--no-cover", action="store_true", help="不重新抓取封面，只更新数字（正常模式下）")
    p_update.set_defaults(func=cmd_update)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()    